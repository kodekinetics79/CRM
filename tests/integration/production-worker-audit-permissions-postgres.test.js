import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createProductionHarness,localDatabaseUrl} from '../e2e/production-harness.mjs';
import {createPostgresPool,PERSISTENCE_CODES} from '../../server/persistence/index.js';
import {createCrmRepository} from '../../server/production/crmRepository.js';
import {createSensitiveAuditService} from '../../server/production/sensitiveAuditService.js';
import {createWorkerTaskRepository} from '../../server/production/workerTaskRepository.js';
import {createJobRepository} from '../../server/production/jobRepository.js';
import {runWithAuditSession} from '../../server/production/auditContext.js';
import {createProductionJobHandlers,runWorker} from '../../server/production/worker.js';

// Gift/milestone reads and module decisions are explicitly stubbed. Everything from
// worker actor validation through tasks, audit, job claims and settlement uses real PG.
test('audit EXECUTE denial retries both durable task jobs and restoring the grant permits completion',async()=>{
 const h=await createProductionHarness(new URL('../../',import.meta.url).pathname);
 let ownerPool;
 try{
  const url=localDatabaseUrl();
  assert.match(h.database,/^wimblo_browser_[a-z0-9_]+$/);url.pathname=`/${h.database}`;
  ownerPool=createPostgresPool({connectionString:url.toString(),max:1});
  const {tenantId,owner}=h.accounts.desktop,partyId=randomUUID(),giftId=randomUUID(),milestoneId=randomUUID(),grantId=randomUUID();
  const crm=createCrmRepository({tenantPool:h.tenantPool,auditService:createSensitiveAuditService({tenantPool:h.tenantPool})});
  await runWithAuditSession({tenantId,identityId:owner.identityId,tenant:{status:'active'},membership:{status:'active',role:'owner'}},()=>crm.createPerson({tenantId,partyId,displayName:'Worker audit regression',firstName:'Audit',lastName:'Regression',actorIdentityId:owner.identityId}));
  const handlers=createProductionJobHandlers({
   crmRepository:createWorkerTaskRepository({tenantPool:h.tenantPool,crmRepository:crm}),
   moduleService:{authorize:async()=>({allowed:true})},
   fundraisingRepository:{getGiftForJob:async()=>({giftId,status:'posted',partyId,recordedByIdentityId:owner.identityId,amountCents:100,currency:'USD',giftDate:'2026-12-18'})},
   grantsRepository:{getMilestoneForJob:async()=>({milestoneId,grantId,version:1,status:'open',ownerRole:'owner',ownerIdentityId:owner.identityId,funderPartyId:partyId,dueDate:'2026-12-19',name:'Report',grantName:'Local award'})}
  });
  const inputs=[
   {tenantId,jobId:randomUUID(),kind:'fundraising.acknowledgement_task',payload:{giftId,partyId}},
   {tenantId,jobId:randomUUID(),kind:'grants.milestone_reminder',payload:{milestoneId,grantId,milestoneVersion:1}}
  ];
  let time=Date.now();
  const jobs=createJobRepository({tenantPool:h.tenantPool,clock:()=>new Date(time),retryBaseMs:1000,retryMaxMs:1000});
  for(const input of inputs)await jobs.enqueue({...input,idempotencyKey:`audit-permission:${input.jobId}`,maxAttempts:3});
  const {rows:[identity]}=await h.tenantPool.withAdminSession(s=>s.query('SELECT current_user AS role'));
  assert.match(identity.role,/^wimblo_browser_t_[a-z0-9_]+$/);
  const signature='wimblo_platform.append_sensitive_audit(uuid,text,text,text,jsonb)';
  await ownerPool.withAdminSession(s=>s.query(`REVOKE EXECUTE ON FUNCTION ${signature} FROM "${identity.role}"`));
  for(const input of inputs)await assert.rejects(handlers[input.kind](input),error=>error.code===PERSISTENCE_CODES.ISOLATION&&error.detail?.pgCode==='42501');

  async function runOneAttemptEach(expected){
   const controller=new AbortController(),settled=[],logs=[];
   const timer=setTimeout(()=>controller.abort(),10_000);
   const observe=method=>async input=>{
    const result=await jobs[method](input);settled.push({method,jobId:input.jobId});
    if(settled.length===inputs.length)controller.abort();return result;
   };
   try{
    await runWorker({repository:{...jobs,retry:observe('retry'),complete:observe('complete')},handlers,signal:controller.signal,tenantIds:[tenantId],concurrency:1,pollIntervalMs:5,busyPollIntervalMs:5,log:entry=>logs.push(entry)});
   }finally{clearTimeout(timer);}
   assert.deepEqual(logs,[],'worker settlement must not fail');
   assert.equal(settled.length,inputs.length,'both jobs must settle before the bounded deadline');
   assert.deepEqual(new Set(settled.map(item=>item.jobId)),new Set(inputs.map(item=>item.jobId)));
   assert.deepEqual(settled.map(item=>item.method),[expected,expected]);
  }
  const snapshot=()=>h.tenantPool.withTenantSession(tenantId,async s=>({
   jobs:(await s.query('SELECT job_id,state,attempts,completed_at FROM wimblo_platform.durable_jobs WHERE tenant_id=$1 AND job_id=ANY($2::uuid[]) ORDER BY job_id',[tenantId,inputs.map(item=>item.jobId)])).rows,
   attempts:(await s.query('SELECT job_id,attempt,outcome,error_code FROM wimblo_platform.durable_job_attempts WHERE tenant_id=$1 AND job_id=ANY($2::uuid[]) ORDER BY job_id,attempt',[tenantId,inputs.map(item=>item.jobId)])).rows,
   tasks:(await s.query('SELECT task_id FROM crm_tasks WHERE tenant_id=$1 AND task_id=ANY($2::uuid[]) ORDER BY task_id',[tenantId,inputs.map(item=>item.jobId)])).rows,
   audit:(await s.query("SELECT target_id,actor_identity_id FROM wimblo_platform.sensitive_audit WHERE tenant_id=$1 AND target_id=ANY($2::text[]) AND action='crm.task.created' ORDER BY target_id",[tenantId,inputs.map(item=>item.jobId)])).rows
  }));
  await runOneAttemptEach('retry');
  const failed=await snapshot();
  assert.equal(failed.jobs.length,2);assert.equal(failed.attempts.length,2);
  for(const row of failed.jobs){assert.equal(row.state,'retry_wait');assert.equal(row.attempts,1);assert.equal(row.completed_at,null);}
  for(const row of failed.attempts){assert.equal(row.outcome,'retry');assert.equal(row.error_code,PERSISTENCE_CODES.ISOLATION);}
  assert.deepEqual(failed.tasks,[]);assert.deepEqual(failed.audit,[]);

  await ownerPool.withAdminSession(s=>s.query(`GRANT EXECUTE ON FUNCTION ${signature} TO "${identity.role}"`));
  time+=2000; // Advance only the injected job clock; no blocking sleep or timeout widening.
  await runOneAttemptEach('complete');
  const recovered=await snapshot();
  for(const row of recovered.jobs){assert.equal(row.state,'completed');assert.equal(row.attempts,2);assert.ok(row.completed_at);}
  assert.deepEqual(recovered.attempts.map(row=>row.outcome),['retry','completed','retry','completed']);
  assert.deepEqual(new Set(recovered.tasks.map(row=>row.task_id)),new Set(inputs.map(item=>item.jobId)));
  assert.equal(recovered.audit.length,2);
  for(const row of recovered.audit)assert.equal(row.actor_identity_id,owner.identityId);
  for(const input of inputs)assert.equal((await handlers[input.kind](input)).replayed,true);
  assert.deepEqual(await snapshot(),recovered,'replay must not add tasks, audit or attempts');
 }finally{
  try{if(ownerPool)await ownerPool.end();}finally{await h.cleanup();}
 }
});
