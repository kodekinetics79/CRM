import express from 'express';
import {z} from 'zod';
import {OBJECT_MAX_BYTES} from '../persistence/objectStore.js';
import {PERSISTENCE_CODES as C,persistenceFail as fail} from '../persistence/contract.js';
import {documentUploadSchema,documentRevisionSchema,documentPolicySchema,documentPageSchema,parseDocumentInput} from './crmDocumentService.js';

export function installCrmDocumentRoutes(app,{documentService,requireTenantSession,requireCsrf,requireRecentAuthentication}={}){
 if(!documentService)throw new TypeError('Document service is required.');
 for(const guard of [requireTenantSession,requireCsrf,requireRecentAuthentication])if(typeof guard!=='function')throw new TypeError('Document routes require authentication, CSRF and recent-authentication guards.');
 const base='/api/crm/subjects/:subjectId/documents',item=base+'/:documentId';
 const context=req=>({tenantId:req.productionSession.tenantId,actorIdentityId:req.productionSession.identityId,actorRole:req.productionSession.membership.role,auditSession:req.productionSession});
 const ids=req=>parseDocumentInput(z.object({subjectId:z.string().uuid(),documentId:z.string().uuid().optional(),revision:z.coerce.number().int().min(1).max(2147483646).optional()}).strict(),req.params);
 const refreshContext=(req,res,write=false)=>async()=>{
  for(const guard of write?[requireTenantSession,requireCsrf,requireRecentAuthentication]:[requireTenantSession])await new Promise((resolve,reject)=>{
   let settled=false;
   const done=error=>{if(settled)return;settled=true;res.off('finish',denied);res.off('close',denied);error?reject(error):resolve();};
   const denied=()=>done(Object.assign(new Error('Session refresh was refused.'),{status:res.statusCode>=400?res.statusCode:401}));
   res.once('finish',denied);res.once('close',denied);
   if(res.headersSent||res.writableEnded)return denied();
   try{Promise.resolve(guard(req,res,done)).then(()=>{if(res.headersSent||res.writableEnded)denied();},done);}catch(error){done(error);}
  });
  return context(req);
 };
 const write=[requireTenantSession,requireCsrf,requireRecentAuthentication];
 const raw=express.raw({type:'application/octet-stream',limit:OBJECT_MAX_BYTES,inflate:false});
 const upload=revision=>async(req,res)=>{
  if(!req.is('application/octet-stream'))fail(C.INVALID,'Upload actual bytes as application/octet-stream.');
  const query={...req.query};
  if(revision&&typeof query.expectedVersion==='string'&&/^[1-9][0-9]*$/.test(query.expectedVersion))query.expectedVersion=Number(query.expectedVersion);
  const metadata=parseDocumentInput(revision?documentRevisionSchema:documentUploadSchema,query);
  const document=await documentService.upload({...metadata,...ids(req),...context(req),bytes:req.body,refreshContext:refreshContext(req,res,true)});
  res.status(201).json({document});
 };
 app.get(base,requireTenantSession,async(req,res)=>res.json(await documentService.list({...parseDocumentInput(documentPageSchema,req.query),...ids(req),...context(req)})));
 app.post(base,...write,raw,upload(false));
 app.get(base+'/quarantine',requireTenantSession,async(req,res)=>res.json(await documentService.quarantine({...parseDocumentInput(documentPageSchema,req.query),...ids(req),...context(req)})));
 app.get(item+'/revisions',requireTenantSession,async(req,res)=>res.json(await documentService.revisions({...parseDocumentInput(documentPageSchema,req.query),...ids(req),...context(req)})));
 app.post(item+'/revisions',...write,raw,upload(true));
 app.patch(item+'/policy',...write,async(req,res)=>res.json({document:await documentService.updatePolicy({...ids(req),...context(req),policy:parseDocumentInput(documentPolicySchema,req.body)})}));
 app.get(item+'/revisions/:revision/content',requireTenantSession,async(req,res)=>{
  parseDocumentInput(z.object({}).strict(),req.query);
  const result=await documentService.download({...ids(req),...context(req),refreshContext:refreshContext(req,res)});
  res.set({'Content-Type':result.contentType,'Content-Disposition':`attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(result.fileName).replace(/[!'()*]/g,char=>'%'+char.charCodeAt(0).toString(16).toUpperCase())}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",'Content-Length':String(result.bytes.length)});
  res.end(result.bytes);
 });
}
