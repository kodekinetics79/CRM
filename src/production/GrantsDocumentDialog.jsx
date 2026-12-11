import React,{useMemo} from 'react';
import GrantsFormDialog from './GrantsFormDialog.jsx';
import {createGrantsApi} from './grantsApi.js';
import {DOCUMENT_CATEGORIES,DOCUMENT_SOURCES,DOCUMENT_STATUSES,VISIBILITIES} from './grantsLabels.js';

const HEX_64=/^[0-9a-f]{64}$/;
const present=value=>value!==''&&value!==null&&value!==undefined;

// Registers evidence for a grant. There is no upload in this release, so evidence is either an external reference with a checksum the member supplies
// (labelled "supplied by staff" everywhere it is shown) or, as an advanced path, an object revision already in the object catalog, whose checksum the
// server reads itself. A checksum is therefore never sent for an object. Owner-and-admin-only visibility is offered to owners and admins only.
export function DocumentRegisterDialog({client,grant,documents=[],access,today,onClose,onDone,onReload}){
  const api=useMemo(()=>createGrantsApi(client),[client]),replaceable=documents.filter(item=>!item.archived).map(item=>({value:item.documentId,label:`${item.title} (${item.evidenceDate})`}));
  const fields=values=>{
    const source=values.source||'external';
    return [
      {name:'title',label:'Title',type:'text',required:true,maxLength:250},
      {name:'category',label:'Category',type:'select',required:true,options:DOCUMENT_CATEGORIES,placeholder:'Choose a category'},
      {name:'docStatus',label:'Document status',type:'select',required:true,options:DOCUMENT_STATUSES,placeholder:'Choose a status',help:'Only final or submitted documents can complete a milestone.'},
      {name:'evidenceDate',label:'Evidence date',type:'date',required:true,value:today,max:today,help:'The date the document was produced or filed; not in the future.'},
      ...(access?.admin?[{name:'visibility',label:'Visible to',type:'select',options:VISIBILITIES,value:'staff'}]:[]),
      {name:'source',label:'Source',type:'select',required:true,options:DOCUMENT_SOURCES,value:'external'},
      ...(replaceable.length?[{name:'supersedesDocumentId',label:'Replaces an earlier document (optional)',type:'select',options:replaceable,placeholder:'Does not replace one'}]:[]),
      ...(source==='object'
        ?[{name:'objectId',label:'Object ID',type:'text',required:true,maxLength:200,help:'The checksum is read from the stored object; you do not enter it.'},
          {name:'objectRevision',label:'Object revision',type:'number',required:true,min:1,max:999999999}]
        :[{name:'externalLocation',label:'Where the document is kept',type:'text',required:true,maxLength:2000,help:'A link or a filing location.'},
          {name:'sha256',label:'SHA-256 checksum',type:'text',required:true,maxLength:64,help:'64 hexadecimal digits. It is recorded as supplied by staff and not independently verified.',
            validate:value=>HEX_64.test(String(value).toLowerCase())?'':'Enter the 64-character SHA-256 checksum (hexadecimal digits only).'}]),
      {name:'fileName',label:'File name (optional)',type:'text',maxLength:255},
      {name:'contentType',label:'Content type (optional)',type:'text',maxLength:200,help:'For example application/pdf.'},
      {name:'sizeBytes',label:'Size in bytes (optional)',type:'number',min:0,max:999999999}
    ];
  };
  async function submit(values){
    const source=values.source||'external',body={title:values.title,category:values.category,docStatus:values.docStatus,evidenceDate:values.evidenceDate,source};
    if(values.visibility==='admin')body.visibility='admin';
    if(source==='external'){body.externalLocation=values.externalLocation;body.sha256=String(values.sha256).toLowerCase();}
    else{body.objectId=values.objectId;body.objectRevision=values.objectRevision;}
    for(const name of ['fileName','contentType','sizeBytes','supersedesDocumentId'])if(present(values[name]))body[name]=values[name];
    onDone('Document registered.',await api.addDocument(grant.grantId,body));
  }
  return <GrantsFormDialog title="Register document" idPrefix="gr-document" client={client} fields={fields} onClose={onClose} onReload={onReload} submitLabel="Register document" onSubmit={submit}
    description="Evidence is registered here, then used to complete milestones. Registered documents are never edited or deleted."/>;
}

export function DocumentArchiveDialog({client,document,onClose,onDone,onReload}){
  const api=useMemo(()=>createGrantsApi(client),[client]);
  return <GrantsFormDialog title="Archive document" idPrefix="gr-archive" client={client} onClose={onClose} onReload={onReload} submitLabel="Archive document"
    description="Archiving takes the document out of use and cannot be undone. A document that is the completion evidence of a milestone cannot be archived."
    fields={[{name:'reason',label:'Reason',type:'textarea',required:true,maxLength:2000,help:'Recorded in the grant history.'}]}
    onSubmit={async values=>onDone('Document archived.',await api.archiveDocument(document.documentId,{expectedVersion:document.version,reason:values.reason}))}/>;
}
