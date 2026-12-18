import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {installCrmDocumentRoutes} from '../server/production/crmDocumentRoutes.js';

test('a session guard that sends a denial during I/O refresh settles without bytes or a second response',async t=>{
 const app=express();let attempts=0,settled=false;const session={tenantId:randomUUID(),identityId:randomUUID(),membership:{role:'owner'}};
 installCrmDocumentRoutes(app,{requireTenantSession:(req,res,next)=>{if(++attempts>1)return res.status(401).json({error:'Session revoked'});req.productionSession=session;next();},requireCsrf:(req,res,next)=>next(),requireRecentAuthentication:(req,res,next)=>next(),documentService:{async download({refreshContext}){try{await refreshContext();return {bytes:Buffer.from('PRIVATE'),fileName:'evidence.txt',contentType:'text/plain'};}finally{settled=true;}}}});
 let errors=0;app.use((error,req,res,next)=>{errors++;if(res.headersSent)return;res.status(error.status||500).json({error:'Failed'});});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
 const response=await fetch(`http://127.0.0.1:${server.address().port}/api/crm/subjects/${randomUUID()}/documents/${randomUUID()}/revisions/1/content`);
 assert.equal(response.status,401);assert.doesNotMatch(await response.text(),/PRIVATE/);await new Promise(resolve=>setTimeout(resolve,20));assert.equal(settled,true);assert.equal(errors,1);
});
