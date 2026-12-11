// Display labels, the stage graph and small pure rules for the Grants pack (see docs/superpowers/plans/2026-12-11-grants-pack-v1.md, sections 3 and 8).
// The server is the authority for every rule here; this module only decides what the screens offer so a person is not led into a refusal.
import {MONTHS} from './fundraisingLabels.js';

const list=pairs=>Object.freeze(pairs.map(([value,label])=>Object.freeze({value,label})));

export const GRANT_STAGES=list([['prospect','Prospect'],['preparing','Preparing'],['submitted','Submitted'],['awarded','Awarded'],['declined','Declined'],['closed','Closed']]);
export const MILESTONE_KINDS=list([['application','Application'],['report','Report'],['agreement','Agreement']]);
export const MILESTONE_STATUSES=list([['open','Open'],['completed','Completed']]);
export const DOCUMENT_CATEGORIES=list([['proposal','Proposal'],['report','Report'],['agreement','Agreement'],['other','Other']]);
export const DOCUMENT_STATUSES=list([['draft','Draft'],['final','Final'],['submitted','Submitted']]);
export const VISIBILITIES=list([['staff','Staff and above'],['admin','Owner and admin only']]);
export const DOCUMENT_SOURCES=list([['external','External reference'],['object','Stored object (advanced)']]);
export const INTEGRITY_BASES=list([['object_catalog','Checked against the stored object'],['staff_supplied','Supplied by staff, not independently verified']]);
export const DRIFT_REASONS=list([['gift_missing','The gift can no longer be found'],['gift_not_posted','The gift was voided or refunded'],['amount_changed','The gift amount changed after it was linked'],
  ['party_changed','The gift now belongs to a different donor'],['currency_changed','The gift currency changed'],['type_changed','The gift is no longer a grant gift']]);

// A milestone kind maps to the evidence category that can complete it.
export const KIND_CATEGORY=Object.freeze({application:'proposal',report:'report',agreement:'agreement'});
export const EVIDENCE_STATUSES=Object.freeze(['final','submitted']);
const STAFF_ROLES=Object.freeze(['owner','admin','staff']);

// One entry per allowed move. `route` is the endpoint family (reopen-type moves are admin only and use /reopen), `reason` is none | optional | required,
// `fields` are the extra inputs the move needs, and `when` narrows a move to the grants it applies to.
const move=(to,label,{route='stage',role='staff',reason='none',fields=[],when=null}={})=>Object.freeze({to,label,route,role,reason,fields:Object.freeze(fields),when});
const SUBMIT=move('submitted','Mark as submitted',{fields:['submittedOn']});
export const NEXT_STAGES=Object.freeze({
  prospect:Object.freeze([move('preparing','Start preparing'),SUBMIT,move('closed','Withdraw or abandon',{reason:'required'})]),
  preparing:Object.freeze([move('prospect','Return to prospect',{reason:'required'}),SUBMIT,move('closed','Withdraw or abandon',{reason:'required'})]),
  submitted:Object.freeze([move('preparing','Withdraw to rework',{reason:'required'}),
    move('awarded','Record award',{fields:['decisionDate','awardedCents','awardPeriodStart','awardPeriodEnd']}),move('declined','Record decline',{reason:'optional',fields:['decisionDate']}),
    move('closed','Withdraw or abandon',{reason:'required'})]),
  awarded:Object.freeze([move('closed','Close out',{reason:'required'}),move('submitted','Rescind award',{route:'reopen',role:'admin',reason:'required'})]),
  declined:Object.freeze([move('submitted','Reopen as submitted',{route:'reopen',role:'admin',reason:'required'})]),
  closed:Object.freeze([move('preparing','Reopen to preparing',{route:'reopen',role:'admin',reason:'required',when:grant=>grant.awardedCents===null||grant.awardedCents===undefined}),
    move('awarded','Reopen as awarded',{route:'reopen',role:'admin',reason:'required',when:grant=>Number.isSafeInteger(grant.awardedCents)})])
});

export function allowedNextStages(grant,{writable=false,admin=false}={}){
  if(!writable||!grant)return [];
  return (NEXT_STAGES[grant.stage]||[]).filter(entry=>(entry.role!=='admin'||admin)&&(!entry.when||entry.when(grant)));
}

// Evidence that may complete a milestone: matching category, final or submitted, not archived, and admin-only documents only for owner/admin.
export const eligibleEvidence=(documents,milestone,{admin=false}={})=>(Array.isArray(documents)?documents:[]).filter(item=>
  item.category===KIND_CATEGORY[milestone?.kind]&&EVIDENCE_STATUSES.includes(item.docStatus)&&!item.archived&&(item.visibility!=='admin'||admin));
export const eligibleOwners=members=>(Array.isArray(members)?members:[]).filter(item=>STAFF_ROLES.includes(item.role));
export const isOverdue=(item,today)=>item?.status==='open'&&typeof item.dueDate==='string'&&item.dueDate<today;

const EVENT_LABELS=Object.freeze({'grant.created':'Grant created','grant.updated':'Grant details changed','grant.stage_changed':'Stage changed','grant.reopened':'Grant reopened',
  'grant.award_amended':'Award amended','document.registered':'Document registered','document.archived':'Document archived','milestone.created':'Milestone added',
  'milestone.updated':'Milestone changed','milestone.completed':'Milestone completed','milestone.reopened':'Milestone reopened','gift_link.created':'Gift linked','gift_link.unlinked':'Gift unlinked'});
export function eventLabel(action){
  if(typeof action!=='string'||!action)return 'Change recorded';
  if(EVENT_LABELS[action])return EVENT_LABELS[action];
  const text=action.replace(/[._]+/g,' ').trim();
  return text?text[0].toUpperCase()+text.slice(1):'Change recorded';
}

// Calendar helpers. Everything is plain ISO text and UTC arithmetic so the same day never shifts with the viewer's time zone.
const pad=value=>String(value).padStart(2,'0');
export function monthBounds(month){
  const [year,number]=month.split('-').map(Number),last=new Date(Date.UTC(year,number,0)).getUTCDate();
  return {from:`${year}-${pad(number)}-01`,to:`${year}-${pad(number)}-${pad(last)}`};
}
export function shiftMonth(month,delta){
  const [year,number]=month.split('-').map(Number),next=new Date(Date.UTC(year,number-1+delta,1));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth()+1)}`;
}
export const monthLabel=month=>{const [year,number]=month.split('-').map(Number);return `${MONTHS[number-1]?.label??month} ${year}`;};
export function addDays(date,days){
  const next=new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate()+days);
  return next.toISOString().slice(0,10);
}
