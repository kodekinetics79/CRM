// Deterministic, read-only Grants data for the offline synthetic evaluation. Nothing here reads a clock, a random source or the network. Funders are the
// synthetic Organization parties (the two ids below are in the synthetic party list), every name carries "(Synthetic)", and there is no personal data.
// Shapes follow section 4 of docs/superpowers/plans/2026-12-11-grants-pack-v1.md exactly, so the screens cannot tell this client from the real routes.
import {addDays} from './grantsLabels.js';

const U=index=>`b0000000-0000-4000-8000-${String(index).padStart(12,'0')}`;
export const SYNTHETIC_RIVERBEND_ID='20000000-0000-4000-8000-0000000000a1';
const ATLAS='20000000-0000-4000-8000-000000000001',IDENTITY='10000000-0000-4000-8000-000000000002',AS_OF='2026-11-30',SHA='ab12cd34'.repeat(8);
export const GRANTS_DATASETS=Object.freeze(['grants','grant_milestones']);
const STAGES=['prospect','preparing','submitted','awarded','declined','closed'];

const grant=(n,fields)=>({
  grantId:U(n),currency:'USD',externalRef:null,notes:null,submittedOn:null,decisionDate:null,awardedCents:null,awardPeriodStart:null,awardPeriodEnd:null,createdByIdentityId:IDENTITY,version:1,
  createdAt:'2026-08-01T10:00:00.000Z',updatedAt:'2026-08-01T10:00:00.000Z',...fields
});
const grants=[
  grant(1,{funderPartyId:SYNTHETIC_RIVERBEND_ID,name:'Literacy programme 2027 (Synthetic)',stage:'awarded',requestedCents:2500050,applicationDeadline:'2026-09-30',submittedOn:'2026-09-20',decisionDate:'2026-11-05',
    awardedCents:2000000,awardPeriodStart:'2027-01-01',awardPeriodEnd:'2027-12-31',externalRef:'SYN-RCF-17',notes:'Synthetic multi-year literacy work.',version:4,updatedAt:'2026-11-05T10:00:00.000Z'}),
  grant(2,{funderPartyId:ATLAS,name:'Community garden build (Synthetic)',stage:'prospect',requestedCents:1234567,applicationDeadline:'2027-01-31',notes:'Synthetic sample prospect.'}),
  grant(3,{funderPartyId:SYNTHETIC_RIVERBEND_ID,name:'Youth mentoring pilot (Synthetic)',stage:'submitted',requestedCents:800000,applicationDeadline:'2026-10-31',submittedOn:'2026-10-28',version:3}),
  grant(4,{funderPartyId:ATLAS,name:'Equipment replacement (Synthetic)',stage:'declined',requestedCents:500000,applicationDeadline:'2026-06-30',submittedOn:'2026-06-20',decisionDate:'2026-09-15',version:4})
];
const funderNames={[SYNTHETIC_RIVERBEND_ID]:'Riverbend Community Fund (Synthetic)',[ATLAS]:'Atlas Workshop (Synthetic)'};

const milestone=(n,grantId,fields)=>({
  milestoneId:U(n),grantId,ownerIdentityId:IDENTITY,status:'open',reminderDaysBefore:null,adminOnly:false,completion:null,version:1,createdAt:'2026-08-05T10:00:00.000Z',updatedAt:'2026-08-05T10:00:00.000Z',...fields
});
const milestones=[
  milestone(20,U(1),{name:'Signed award agreement',kind:'agreement',dueDate:'2026-11-10',status:'completed',version:2,
    completion:{completedOn:'2026-11-08',documentId:U(30),reference:'Filed with the funder portal (synthetic).',sha256:SHA,completedByIdentityId:IDENTITY,completedAt:'2026-11-08T15:00:00.000Z'}}),
  milestone(21,U(1),{name:'Interim progress report',kind:'report',dueDate:'2026-11-15',reminderDaysBefore:7}),
  milestone(22,U(1),{name:'Final report',kind:'report',dueDate:'2027-12-31'}),
  milestone(23,U(2),{name:'Letter of intent',kind:'application',dueDate:'2026-12-15'})
];
const documents=[
  {documentId:U(30),grantId:U(1),title:'Award agreement (Synthetic)',category:'agreement',docStatus:'final',evidenceDate:'2026-11-08',visibility:'staff',source:'external',objectId:null,objectRevision:null,
    externalLocation:'https://files.example/synthetic-award-agreement.pdf',fileName:'synthetic-award-agreement.pdf',contentType:'application/pdf',sizeBytes:48213,sha256:SHA,integrityBasis:'staff_supplied',
    supersedesDocumentId:null,addedByIdentityId:IDENTITY,archived:null,version:1,createdAt:'2026-11-08T14:00:00.000Z'},
  {documentId:U(31),grantId:U(1),title:'Interim report draft (Synthetic)',category:'report',docStatus:'draft',evidenceDate:'2026-11-25',visibility:'staff',source:'external',objectId:null,objectRevision:null,
    externalLocation:'https://files.example/synthetic-interim-report.pdf',fileName:'synthetic-interim-report.pdf',contentType:'application/pdf',sizeBytes:20480,sha256:'9f'.repeat(32),integrityBasis:'staff_supplied',
    supersedesDocumentId:null,addedByIdentityId:IDENTITY,archived:null,version:1,createdAt:'2026-11-25T14:00:00.000Z'}
];
const giftLinks=[
  {linkId:U(40),grantId:U(1),giftId:U(60),amountCentsAtLink:750000,currency:'USD',giftDateAtLink:'2026-11-20',linkedByIdentityId:IDENTITY,linkedAt:'2026-11-21T10:00:00.000Z',unlinked:null,version:1},
  {linkId:U(41),grantId:U(1),giftId:U(61),amountCentsAtLink:100000,currency:'USD',giftDateAtLink:'2026-11-12',linkedByIdentityId:IDENTITY,linkedAt:'2026-11-13T10:00:00.000Z',
    unlinked:{at:'2026-11-22T09:00:00.000Z',byIdentityId:IDENTITY,reason:'Linked to the wrong award (synthetic).'},version:2}
];
const event=(n,grantId,targetType,targetId,action,at,details={})=>({eventId:U(n),grantId,targetType,targetId,action,actorIdentityId:IDENTITY,details,at});
const events=[
  event(90,U(1),'gift_link',U(40),'gift_link.created','2026-11-21T10:00:00.000Z'),
  event(91,U(1),'milestone',U(20),'milestone.completed','2026-11-08T15:00:00.000Z'),
  event(92,U(1),'application',U(1),'grant.stage_changed','2026-11-05T10:00:00.000Z',{from:'submitted',to:'awarded',reason:'Panel approved the full request (synthetic).'}),
  event(93,U(1),'application',U(1),'grant.stage_changed','2026-09-20T10:00:00.000Z',{from:'preparing',to:'submitted'}),
  event(94,U(1),'application',U(1),'grant.created','2026-08-01T10:00:00.000Z'),
  ...grants.slice(1).map((item,index)=>event(95+index,item.grantId,'application',item.grantId,'grant.created','2026-08-01T10:00:00.000Z'))
];

export const SYNTHETIC_GRANTS={asOf:AS_OF,funderNames,grants,milestones,documents,giftLinks,events};

const view=(data,item)=>{
  const open=data.milestones.filter(entry=>entry.grantId===item.grantId&&entry.status==='open').sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  return {...item,funderName:data.funderNames[item.funderPartyId]||'Unknown funder',openMilestoneCount:open.length,nextMilestoneDue:open[0]?.dueDate??null};
};
const listItem=(data,item,asOf)=>{
  const parent=data.grants.find(entry=>entry.grantId===item.grantId);
  return {...item,grantName:parent.name,funderPartyId:parent.funderPartyId,overdue:item.status==='open'&&item.dueDate<asOf};
};
const page=(items,query,limit=50)=>{
  const size=Math.min(100,Math.max(1,Number(query.get('limit')||limit))),offset=Math.max(0,Number(query.get('cursor')||0)),slice=items.slice(offset,offset+size);
  return {slice,nextCursor:offset+slice.length<items.length?String(offset+slice.length):null};
};
const missing=message=>Object.assign(new Error(message),{status:404,code:'NOT_FOUND'});
const byDate=key=>(a,b)=>a[key].localeCompare(b[key])||(a.grantId||a.milestoneId).localeCompare(b.grantId||b.milestoneId);

function summarize(data,asOf){
  const sum=rows=>rows.reduce((total,row)=>total+row.requestedCents,0),from=addDays(asOf,-365),soon=addDays(asOf,30),recent=addDays(asOf,-30);
  const stages=Object.fromEntries(STAGES.map(stage=>{const rows=data.grants.filter(item=>item.stage===stage);return [stage,{count:rows.length,requestedCents:sum(rows)}];}));
  const decided=data.grants.filter(item=>item.decisionDate&&item.decisionDate>from&&item.decisionDate<=asOf),awarded=decided.filter(item=>item.stage==='awarded');
  const open=data.milestones.filter(item=>item.status==='open').sort(byDate('dueDate'));
  return {asOf,pipeline:[{currency:'USD',stages}],
    decisionsLast365:[{currency:'USD',awardedCount:awarded.length,awardedCents:awarded.reduce((total,item)=>total+item.awardedCents,0),declinedCount:decided.filter(item=>item.stage==='declined').length}],
    milestones:{open:open.length,overdue:open.filter(item=>item.dueDate<asOf).length,dueNext30:open.filter(item=>item.dueDate>=asOf&&item.dueDate<=soon).length,
      completedLast30:data.milestones.filter(item=>item.status==='completed'&&item.completion.completedOn>=recent&&item.completion.completedOn<=asOf).length},
    upcoming:open.slice(0,10).map(item=>listItem(data,item,asOf))};
}

function reconcile(data,grantId,asOf){
  const item=data.grants.find(entry=>entry.grantId===grantId);
  if(!item)throw missing('Grant not found.');
  const active=data.giftLinks.filter(entry=>entry.grantId===grantId&&!entry.unlinked),linkedCents=active.reduce((total,entry)=>total+entry.amountCentsAtLink,0);
  // The synthetic gift ids below are deliberately not in the synthetic Fundraising data, which is how this evaluation shows a drifted link.
  const drift=active.map(entry=>({linkId:entry.linkId,giftId:entry.giftId,reason:'gift_missing'})),receivedCents=0;
  return {available:true,asOf,currency:item.currency,requestedCents:item.requestedCents,awardedCents:item.awardedCents,awardUnknown:item.stage==='awarded'&&item.awardedCents===null,linkedCents,receivedCents,
    balanceCents:Math.max(0,(item.awardedCents??0)-receivedCents),drift};
}

// Returns the body the real route would send, or throws {status} for anything that is not a read.
export function syntheticGrantsResponse(data,verb,path,query){
  if(verb!=='GET')throw Object.assign(new Error('Grants is read-only in this synthetic evaluation.'),{status:403,code:'MODULE_READ_ONLY'});
  const asOf=query.get('asOf')||data.asOf;
  if(path==='/'||path===''){
    const matching=data.grants.filter(item=>(!query.get('stage')||item.stage===query.get('stage'))&&(!query.get('funderPartyId')||item.funderPartyId===query.get('funderPartyId'))
      &&(!query.get('deadlineFrom')||item.applicationDeadline>=query.get('deadlineFrom'))&&(!query.get('deadlineTo')||item.applicationDeadline<=query.get('deadlineTo'))).sort(byDate('applicationDeadline'));
    const {slice,nextCursor}=page(matching,query);
    return {grants:slice.map(item=>view(data,item)),nextCursor};
  }
  if(path==='/summary')return summarize(data,asOf);
  if(path==='/milestones'){
    const matching=data.milestones.filter(item=>(!query.get('from')||item.dueDate>=query.get('from'))&&(!query.get('to')||item.dueDate<=query.get('to'))&&(!query.get('status')||item.status===query.get('status'))
      &&(!query.get('kind')||item.kind===query.get('kind'))&&(!query.get('ownerIdentityId')||item.ownerIdentityId===query.get('ownerIdentityId'))&&(!query.get('grantId')||item.grantId===query.get('grantId'))).sort(byDate('dueDate'));
    const {slice,nextCursor}=page(matching,query);
    return {milestones:slice.map(item=>listItem(data,item,data.asOf)),nextCursor};
  }
  const milestoneMatch=path.match(/^\/milestones\/([^/]+)$/);
  if(milestoneMatch){
    const item=data.milestones.find(entry=>entry.milestoneId===milestoneMatch[1]);
    if(!item)throw missing('Milestone not found.');
    return {milestone:item,events:data.events.filter(entry=>entry.targetId===item.milestoneId)};
  }
  const reconcileMatch=path.match(/^\/([^/]+)\/reconciliation$/);
  if(reconcileMatch)return reconcile(data,reconcileMatch[1],asOf);
  const grantMatch=path.match(/^\/([^/]+)$/);
  if(grantMatch){
    const item=data.grants.find(entry=>entry.grantId===grantMatch[1]);
    if(!item)throw missing('Grant not found.');
    const own=entry=>entry.grantId===item.grantId;
    return {grant:view(data,item),milestones:data.milestones.filter(own),documents:data.documents.filter(own),giftLinks:data.giftLinks.filter(own),events:data.events.filter(own).slice(0,100),eventsTruncated:false};
  }
  throw Object.assign(new Error('Synthetic evaluation route is unavailable.'),{status:404,code:'NOT_FOUND'});
}

// Report builder answers: the same dataset and field names as the server, over the synthetic rows.
const reportRows={
  grants:data=>data.grants.map(item=>({name:item.name,stage:item.stage,currency:item.currency,externalRef:item.externalRef,requestedCents:item.requestedCents,awardedCents:item.awardedCents,
    applicationDeadline:item.applicationDeadline,submittedOn:item.submittedOn,decisionDate:item.decisionDate,awardPeriodStart:item.awardPeriodStart,awardPeriodEnd:item.awardPeriodEnd,
    funderPartyId:item.funderPartyId,createdAt:item.createdAt})),
  grant_milestones:data=>data.milestones.map(item=>({name:item.name,kind:item.kind,status:item.status,dueDate:item.dueDate,completedOn:item.completion?.completedOn??null,grantId:item.grantId,
    ownerIdentityId:item.ownerIdentityId,createdAt:item.createdAt}))
};
const reportDate={grants:'applicationDeadline',grant_milestones:'dueDate'};
const isoDay=/^\d{4}-\d{2}-\d{2}$/;
function matches(row,{field,operator,value}){
  const have=row[field];
  if(have===null||have===undefined)return operator==='neq';
  if(operator==='contains')return String(have).toLowerCase().includes(String(value).toLowerCase());
  const left=typeof value==='number'?Number(have):isoDay.test(value)?String(have).slice(0,10):String(have);
  return operator==='eq'?left===value:operator==='neq'?left!==value:operator==='gte'?left>=value:left<=value;
}
export function syntheticGrantsDashboard(data,dataset,from,to){
  const column=reportDate[dataset];
  return {dataset,total:reportRows[dataset](data).filter(row=>(!from||row[column]>=from)&&(!to||row[column]<=to)).length};
}
export function syntheticGrantsReport(data,definition){
  const dataset=definition.dataset,columns=definition.columns||[],rows=reportRows[dataset](data).filter(row=>(definition.filters||[]).every(filter=>matches(row,filter)));
  return {dataset,rows:rows.slice(0,100).map(row=>Object.fromEntries(columns.map(name=>[name,row[name]??null]))),truncated:rows.length>100};
}
