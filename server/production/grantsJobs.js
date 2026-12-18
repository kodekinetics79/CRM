import {PERSISTENCE_CODES} from '../persistence/contract.js';

// Background job handlers for the grants pack (plan section 6). One kind: an open milestone with a reminder window becomes a CRM task for
// the milestone owner, attached to the funder party. The task id IS the job id, so a retried job finds its own task.
export const MILESTONE_REMINDER_KIND='grants.milestone_reminder';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid=value=>typeof value==='string'&&UUID.test(value);
const ELIGIBLE_OWNER_ROLES=new Set(['owner','admin','staff']);
const MAX_TITLE=300,MAX_GRANT_NAME_IN_TITLE=100;
const invalid=message=>{const error=new Error(message);error.code=PERSISTENCE_CODES.INVALID;return error;};

function formatDate(value){
 const text=value instanceof Date?value.toISOString().slice(0,10):String(value??'').slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(text))throw invalid('Milestone due date is invalid.');
 return text;
}
// CRM tasks are visible to non-admin CRM users, so an admin-only milestone must reveal neither its name nor its grant.
function titleFor(milestone,dueDate){
 const base=`Grant milestone due ${dueDate}`;
 if(milestone.adminOnly===true)return base;
 const grantName=String(milestone.grantName??'').slice(0,MAX_GRANT_NAME_IN_TITLE),prefix=`${base}: `,budget=MAX_TITLE-prefix.length-grantName.length-3;
 const name=String(milestone.name??''),fitted=name.length>budget?`${name.slice(0,Math.max(0,budget-1))}…`:name;
 return `${prefix}${fitted} (${grantName})`;
}

export function createGrantsJobHandlers({grantsRepository,crmRepository,moduleService}={}){
 if(!grantsRepository||typeof grantsRepository.getMilestoneForJob!=='function')throw new TypeError('A grants repository with job milestone lookup is required.');
 if(!crmRepository||typeof crmRepository.createTask!=='function'||typeof crmRepository.getTask!=='function')throw new TypeError('A CRM repository with task lookup and creation is required.');
 if(!moduleService||typeof moduleService.authorize!=='function')throw new TypeError('A module service is required so suspended modules can deny background jobs.');

 // The task for this job, or null. Only "not found" means absent; any other failure must reach the worker for a retry.
 async function existingTask(tenantId,taskId){
  try{return await crmRepository.getTask(tenantId,taskId);}
  catch(error){if(error?.code===PERSISTENCE_CODES.NOT_FOUND)return null;throw error;}
 }
 const replayed=(task,jobId,milestoneId)=>({outcome:'delivered',replayed:true,taskId:jobId,milestoneId,subjectId:task.subjectId});

 return Object.freeze({
  [MILESTONE_REMINDER_KIND]:async job=>{
   const {tenantId,jobId}=job,milestoneId=job.payload?.milestoneId,expectedVersion=job.payload?.milestoneVersion,suppressed=reason=>({outcome:'suppressed',reason,milestoneId});
   // Authorization comes first: a suspended pack must neither read nor write on its behalf (the worker turns this outcome into a retry).
   for(const code of ['grants','core']){
    const access=await moduleService.authorize({tenantId,code,action:'job'});
    if(!access.allowed)return suppressed('module_suspended');
   }
   if(!isUuid(milestoneId)||!isUuid(job.payload?.grantId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)return suppressed('invalid_payload');
   // A retry after the task was created (job completion lost) is a success, whatever the milestone looks like now.
   const prior=await existingTask(tenantId,jobId);
   if(prior)return replayed(prior,jobId,milestoneId);
   const milestone=await grantsRepository.getMilestoneForJob(tenantId,milestoneId);
   if(!milestone)return suppressed('missing_milestone');
   if(Number(milestone.version)!==expectedVersion)return suppressed('stale_version');
   if(milestone.status!=='open')return suppressed('not_open');
   if(!ELIGIBLE_OWNER_ROLES.has(milestone.ownerRole))return suppressed('owner_ineligible');
   const title=titleFor(milestone,formatDate(milestone.dueDate));
   try{
    // dueAt stays null: a date-only value would shift across time zones, so the due date lives in the title.
    await crmRepository.createTask({tenantId,taskId:jobId,subjectId:milestone.funderPartyId,ownerIdentityId:milestone.ownerIdentityId,actorIdentityId:milestone.ownerIdentityId,title});
   }catch(error){
    // Suppress only confirmed business ineligibility; database/audit failures must retry.
    if(error?.code===PERSISTENCE_CODES.ISOLATION&&['inactive_membership','worker_actor_ineligible'].includes(error.detail?.reason))return suppressed('owner_ineligible');
    if(error?.code===PERSISTENCE_CODES.NOT_FOUND)return suppressed('missing_party');
    // Lost a race with another attempt of the same job: the task now exists, which is a replay.
    if(error?.code===PERSISTENCE_CODES.CONFLICT&&error.detail?.pgCode==='23505'){const task=await existingTask(tenantId,jobId);if(task)return replayed(task,jobId,milestoneId);}
    throw error;
   }
   return {outcome:'delivered',replayed:false,taskId:jobId,milestoneId,subjectId:milestone.funderPartyId};
  }
 });
}
