import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createProductionHarness} from '../e2e/production-harness.mjs';
import {createCrmRepository} from '../../server/production/crmRepository.js';
import {createSensitiveAuditService} from '../../server/production/sensitiveAuditService.js';
import {runWithAuditSession} from '../../server/production/auditContext.js';
import {createFundraisingJobHandlers} from '../../server/production/fundraisingJobs.js';
import {createGrantsJobHandlers} from '../../server/production/grantsJobs.js';
import {createFundraisingRepository} from '../../server/production/fundraisingRepository.js';

// Durable source values are supplied to isolate worker task/audit integration; the task,
// membership checks, tenant status and audit persistence below use real PostgreSQL.
test('task assignment and both worker task kinds persist with trusted audit wiring',async()=>{
 const h=await createProductionHarness(new URL('../../',import.meta.url).pathname);
 try{
  const {tenantId,owner,viewer}=h.accounts.desktop,partyId=randomUUID();
  const ctx={tenantId,identityId:owner.identityId,tenant:{status:'active'},membership:{status:'active',role:'owner'}};
  const auditService=createSensitiveAuditService({tenantPool:h.tenantPool});
  const fundraisingRepository=createFundraisingRepository({tenantPool:h.tenantPool,auditService});
  const settingsInput={tenantId,actorIdentityId:owner.identityId,baseCurrency:'USD',fiscalYearStartMonth:1,acknowledgementTaskEnabled:true};
  await assert.rejects(fundraisingRepository.updateSettings(settingsInput),/trusted active tenant session/);
  await fundraisingRepository.updateSettings({...settingsInput,auditSession:ctx});
  const settingsAudit=await auditService.list({tenantId});
  const settingsEvent=settingsAudit.entries.find(entry=>entry.action.endsWith('settings.created'));
  assert.ok(settingsEvent,'fundraising settings must appear in the unified audit history');
  assert.equal(settingsEvent.actorIdentityId,owner.identityId);
  const crm=createCrmRepository({tenantPool:h.tenantPool,auditService});
  await runWithAuditSession(ctx,()=>crm.createPerson({tenantId,partyId,displayName:'Audit task test',actorIdentityId:owner.identityId,firstName:'Audit',lastName:'Task'}));
  const task=await runWithAuditSession(ctx,()=>crm.createTask({tenantId,subjectId:partyId,ownerIdentityId:viewer.identityId,actorIdentityId:owner.identityId,title:'Assigned to another member'}));
  assert.equal(task.ownerIdentityId,viewer.identityId);
  const {createWorkerTaskRepository}=await import('../../server/production/workerTaskRepository.js');
  const workerCrm=createWorkerTaskRepository({tenantPool:h.tenantPool,crmRepository:crm});
  const moduleService={authorize:async()=>({allowed:true})},giftId=randomUUID(),milestoneId=randomUUID(),grantId=randomUUID(),jobs=[randomUUID(),randomUUID()];
  const fundraising=createFundraisingJobHandlers({crmRepository:workerCrm,moduleService,fundraisingRepository:{getGiftForJob:async()=>({giftId,status:'posted',partyId,recordedByIdentityId:owner.identityId,amountCents:700,currency:'USD',giftDate:'2026-12-18'})}});
  const grants=createGrantsJobHandlers({crmRepository:workerCrm,moduleService,grantsRepository:{getMilestoneForJob:async()=>({milestoneId,grantId,version:1,status:'open',ownerRole:'owner',ownerIdentityId:owner.identityId,funderPartyId:partyId,dueDate:'2026-12-19',name:'Report',grantName:'Local award'})}});
  const inputs=[{tenantId,jobId:jobs[0],payload:{giftId,partyId}},{tenantId,jobId:jobs[1],payload:{milestoneId,grantId,milestoneVersion:1}}];
  const handlers=[fundraising['fundraising.acknowledgement_task'],grants['grants.milestone_reminder']];
  for(let i=0;i<handlers.length;i++){
   assert.equal((await handlers[i](inputs[i])).outcome,'delivered');
   assert.equal((await handlers[i](inputs[i])).replayed,true);
   const saved=await crm.getTask(tenantId,jobs[i]);assert.equal(saved.ownerIdentityId,owner.identityId);
   const {rows}=await h.tenantPool.withTenantSession(tenantId,s=>s.query("SELECT actor_identity_id FROM wimblo_platform.sensitive_audit WHERE tenant_id=$1 AND target_id=$2 AND action='crm.task.created'",[tenantId,jobs[i]]));
   assert.equal(rows.length,1);assert.equal(rows[0].actor_identity_id,owner.identityId);
  }
  await assert.rejects(workerCrm.createTask({tenantId,taskId:randomUUID(),subjectId:partyId,ownerIdentityId:viewer.identityId,actorIdentityId:viewer.identityId,title:'Viewer cannot become background writer'}),/eligible/);
 }finally{await h.cleanup();}
});
