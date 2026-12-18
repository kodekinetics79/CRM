import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createCrmRepository} from '../server/production/crmRepository.js';
import {createSensitiveAuditService} from '../server/production/sensitiveAuditService.js';
import {runWithAuditSession} from '../server/production/auditContext.js';
import {createFundraisingJobHandlers} from '../server/production/fundraisingJobs.js';
import {PERSISTENCE_CODES} from '../server/persistence/contract.js';

function fixture(){
 const tenant=randomUUID(),actor=randomUUID(),owner=randomUUID(),subject=randomUUID(),writes=[];
 const session={query:async(sql,v=[])=>{
  if(sql.includes('subject:get'))return {rows:[{tenant_id:tenant,subject_id:subject,subject_type:'party',version:1}]};
  if(sql.includes('membership:active'))return {rows:[{active:true}]};
  if(sql.includes('set_config'))return {rows:[]};
  if(sql.includes('task:insert')){writes.push(v);return {rows:[{tenant_id:tenant,task_id:v[1],subject_id:subject,title:v[3],status:'open',owner_identity_id:v[5],version:1}]};}
  if(sql.includes('task-event:insert')||sql.includes('audit:sensitive:insert'))return {rows:[{audit_id:1}]};
  throw Error(sql);
 }};
 const pool={withTenantSession:async(_id,fn)=>fn(session),withTransaction:async(_id,fn)=>fn(session)};
 const audit=createSensitiveAuditService({tenantPool:pool}),repository=createCrmRepository({tenantPool:pool,auditService:audit});
 const context={tenantId:tenant,identityId:actor,tenant:{status:'active'},membership:{status:'active',role:'admin'}};
 return {tenant,actor,owner,subject,writes,repository,context};
}
test('trusted actor can assign a task to a different active member',async()=>{
 const f=fixture();const task=await runWithAuditSession(f.context,()=>f.repository.createTask({tenantId:f.tenant,subjectId:f.subject,actorIdentityId:f.actor,ownerIdentityId:f.owner,title:'Call donor'}));
 assert.equal(task.ownerIdentityId,f.owner);assert.equal(f.writes.length,1);
});
test('task assignment still rejects a forged actor before writing',async()=>{
 const f=fixture();await assert.rejects(runWithAuditSession(f.context,()=>f.repository.createTask({tenantId:f.tenant,subjectId:f.subject,actorIdentityId:randomUUID(),ownerIdentityId:f.owner,title:'Call donor'})),/actor/);assert.equal(f.writes.length,0);
});
test('audit-context failures in fundraising jobs propagate for retry instead of permanent suppression',async()=>{
 const f=fixture(),giftId=randomUUID();const failure=Object.assign(new Error('Trusted audit context missing'),{code:PERSISTENCE_CODES.ISOLATION,detail:{reason:'audit_context'}});
 const handlers=createFundraisingJobHandlers({fundraisingRepository:{getGiftForJob:async()=>({status:'posted',partyId:f.subject,recordedByIdentityId:f.actor,amountCents:500,currency:'USD',giftDate:'2026-12-18'})},crmRepository:{getTask:async()=>{throw Object.assign(new Error('absent'),{code:PERSISTENCE_CODES.NOT_FOUND});},createTask:async()=>{throw failure;}},moduleService:{authorize:async()=>({allowed:true})}});
 await assert.rejects(handlers['fundraising.acknowledgement_task']({tenantId:f.tenant,jobId:randomUUID(),payload:{giftId,partyId:f.subject}}),error=>error===failure);
});
