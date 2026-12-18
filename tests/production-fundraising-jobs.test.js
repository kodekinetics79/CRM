import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PERSISTENCE_CODES,PersistenceError} from '../server/persistence/contract.js';
import {createFundraisingJobHandlers} from '../server/production/fundraisingJobs.js';
import {createProductionJobHandlers,loadFundraisingRepository,runWorker} from '../server/production/worker.js';

const KIND='fundraising.acknowledgement_task';
const tenantId=randomUUID(),giftId=randomUUID(),partyId=randomUUID(),recorder=randomUUID(),jobId=randomUUID();
const job=(payload={})=>({tenantId,jobId,kind:KIND,payload:{giftId,partyId,giftVersion:1,...payload}});
const giftRow=(over={})=>({giftId,partyId,status:'posted',acknowledged:false,recordedByIdentityId:recorder,amountCents:125000,currency:'USD',giftDate:'2026-03-01',version:1,...over});
const missing=()=>new PersistenceError(PERSISTENCE_CODES.NOT_FOUND,'Task was not found.');

function fixture({states={},gift=giftRow(),task,createTask,getTask}={}){
 const events=[],created=[];
 const moduleService={async authorize(input){events.push(['authorize',input.code,input.action]);const state=states[input.code]??'enabled';return {allowed:state==='enabled',state,code:input.code,action:input.action};}};
 const fundraisingRepository={async getGiftForJob(tenant,id){events.push(['getGiftForJob',tenant,id]);return gift;}};
 const crmRepository={
  async getTask(tenant,id){events.push(['getTask',tenant,id]);if(getTask)return getTask(tenant,id);if(task)return task;throw missing();},
  async createTask(input){events.push(['createTask']);created.push(input);if(createTask)return createTask(input);return {taskId:input.taskId,subjectId:input.subjectId};}
 };
 return {events,created,handlers:createFundraisingJobHandlers({fundraisingRepository,crmRepository,moduleService})};
}
const run=(f,payload)=>f.handlers[KIND](job(payload));
const wrote=f=>f.events.filter(([name])=>name==='createTask').length;

test('the acknowledgement handler is registered under the planned job kind only',()=>{
 const f=fixture();
 assert.deepEqual(Object.keys(f.handlers),[KIND]);
 assert.ok(Object.isFrozen(f.handlers));
});

test('a posted unacknowledged gift becomes a task whose id is the job id, owned by the recorder',async()=>{
 const f=fixture();
 const result=await run(f);
 assert.deepEqual(result,{outcome:'delivered',replayed:false,taskId:jobId,giftId,subjectId:partyId});
 assert.equal(f.created.length,1);
 const {title,...rest}=f.created[0];
 assert.deepEqual(rest,{tenantId,taskId:jobId,subjectId:partyId,ownerIdentityId:recorder,actorIdentityId:recorder});
 assert.match(title,/Acknowledge/);assert.match(title,/USD 1250\.00/);assert.match(title,/2026-03-01/);assert.ok(title.length<=300);
});

test('task title formats integer cents exactly, including bigint strings and sub-dollar amounts',async()=>{
 for(const [amountCents,text] of [[5,'USD 0.05'],['100','USD 1.00'],['123456789012','USD 1234567890.12'],[1000000000000,'USD 10000000000.00']]){
  const f=fixture({gift:giftRow({amountCents})});
  await run(f);assert.match(f.created[0].title,new RegExp(text.replace('.','\\.')));
 }
 const bad=fixture({gift:giftRow({amountCents:'12.5'})});
 await assert.rejects(()=>run(bad),/amount/i);assert.equal(wrote(bad),0);
});

test('both fundraising and core must authorize job before any repository access',async()=>{
 const f=fixture();await run(f);
 assert.deepEqual(f.events.slice(0,2).map(event=>event.slice(0,3)).sort(),[['authorize','core','job'],['authorize','fundraising','job']]);
 assert.ok(f.events.findIndex(([name])=>name==='getTask')>1);
 assert.ok(f.events.findIndex(([name])=>name==='getGiftForJob')>1);
});

for(const code of ['fundraising','core'])for(const state of ['suspended','retiring','disabled']){
 test(`the job is suppressed as module_suspended with no reads or writes while ${code} is ${state}`,async()=>{
  const f=fixture({states:{[code]:state}});
  const result=await run(f);
  assert.deepEqual(result,{outcome:'suppressed',reason:'module_suspended',giftId});
  assert.deepEqual(f.events.filter(([name])=>name!=='authorize'),[]);
 });
}

test('a suspended module outcome makes the worker fail the job so it is retried, never completed',async()=>{
 const f=fixture({states:{fundraising:'suspended'}});
 const outcomes=[],controller=new AbortController();
 const claimed={...job(),attempt:1,leaseOwner:'w'};let handed=false;
 const repository={async claim(){if(handed)return [];handed=true;return [claimed];},async complete(){outcomes.push('complete');controller.abort();},async retry(input){outcomes.push(['retry',input.errorCode]);controller.abort();},async heartbeat(input){return input;}};
 await runWorker({repository,handlers:f.handlers,signal:controller.signal,tenantIds:[tenantId],pollIntervalMs:1,busyPollIntervalMs:1,sleepFn:async()=>{}});
 assert.deepEqual(outcomes,[['retry','MODULE_SUSPENDED']]);
});

test('missing, unposted, acknowledged and recorderless gifts are suppressed with a reason and write nothing',async()=>{
 const cases=[[null,'missing_gift'],[giftRow({status:'voided'}),'gift_not_posted'],[giftRow({status:'refunded'}),'gift_not_posted'],[giftRow({acknowledged:true}),'already_acknowledged'],[giftRow({recordedByIdentityId:null}),'recorder_inactive']];
 for(const [gift,reason] of cases){
  const f=fixture({gift});
  assert.deepEqual(await run(f),{outcome:'suppressed',reason,giftId},reason);
  assert.equal(wrote(f),0,reason);
 }
});

test('a recorder who is no longer an active member, or a vanished donor, suppresses instead of failing forever',async()=>{
 const inactive=fixture({createTask:async()=>{throw new PersistenceError(PERSISTENCE_CODES.ISOLATION,'Active tenant membership is required.',{reason:'inactive_membership'});}});
 assert.deepEqual(await run(inactive),{outcome:'suppressed',reason:'recorder_inactive',giftId});
 const gone=fixture({createTask:async()=>{throw new PersistenceError(PERSISTENCE_CODES.NOT_FOUND,'CRM subject was not found.');}});
 assert.deepEqual(await run(gone),{outcome:'suppressed',reason:'missing_party',giftId});
});

test('malformed payload identifiers are suppressed before any read',async()=>{
 for(const payload of [{giftId:'nope'},{giftId:undefined},{giftId:123},{partyId:'x'}]){
  const f=fixture();
  const result=await run(f,payload);
  assert.deepEqual([result.outcome,result.reason],['suppressed','invalid_payload'],JSON.stringify(payload));
  assert.deepEqual(f.events.filter(([name])=>name!=='authorize'),[]);
 }
 const noPayload=fixture();
 assert.equal((await noPayload.handlers[KIND]({tenantId,jobId,kind:KIND})).reason,'invalid_payload');
});

test('the current gift party, not the enqueued payload party, is the task subject',async()=>{
 const corrected=randomUUID(),f=fixture({gift:giftRow({partyId:corrected})});
 const result=await run(f);
 assert.equal(f.created[0].subjectId,corrected);assert.equal(result.subjectId,corrected);
});

test('a replay of a delivered job reports delivered with replayed:true and creates nothing',async()=>{
 const f=fixture({task:{taskId:jobId,subjectId:partyId}});
 assert.deepEqual(await run(f),{outcome:'delivered',replayed:true,taskId:jobId,giftId,subjectId:partyId});
 assert.equal(wrote(f),0);
 assert.deepEqual(f.events.find(([name])=>name==='getTask'),['getTask',tenantId,jobId]);
});

test('replay is recognised even after the gift was acknowledged or the recorder left',async()=>{
 const acknowledged=fixture({task:{taskId:jobId,subjectId:partyId},gift:giftRow({acknowledged:true})});
 assert.equal((await run(acknowledged)).replayed,true);
 const gone=fixture({task:{taskId:jobId,subjectId:partyId},gift:null});
 assert.equal((await run(gone)).outcome,'delivered');
 assert.equal(gone.events.some(([name])=>name==='getGiftForJob'),false);
});

test('a lost create race on the task primary key is resolved as a replay, other conflicts are retried',async()=>{
 let first=true;
 const race=fixture({
  getTask:async()=>{if(first){first=false;throw missing();}return {taskId:jobId,subjectId:partyId};},
  createTask:async()=>{throw new PersistenceError(PERSISTENCE_CODES.CONFLICT,'duplicate key',{pgCode:'23505'});}
 });
 assert.deepEqual(await run(race),{outcome:'delivered',replayed:true,taskId:jobId,giftId,subjectId:partyId});
 const serialization=fixture({createTask:async()=>{throw new PersistenceError(PERSISTENCE_CODES.CONFLICT,'serialization',{pgCode:'40001',transactionRetryable:true});}});
 await assert.rejects(()=>run(serialization),/serialization/);
});

test('infrastructure errors propagate so the worker retries the job',async()=>{
 const boom=message=>()=>{throw new Error(message);};
 const control=fixture();
 control.handlers=createFundraisingJobHandlers({fundraisingRepository:{getGiftForJob:async()=>giftRow()},crmRepository:{getTask:async()=>{throw missing();},createTask:async()=>({})},moduleService:{authorize:boom('control plane unavailable')}});
 await assert.rejects(()=>control.handlers[KIND](job()),/control plane unavailable/);
 await assert.rejects(()=>run(fixture({createTask:boom('database down')})),/database down/);
 await assert.rejects(()=>run(fixture({getTask:boom('database down')})),/database down/);
 const loader=createFundraisingJobHandlers({fundraisingRepository:{getGiftForJob:boom('read failed')},crmRepository:{getTask:async()=>{throw missing();},createTask:async()=>({})},moduleService:{authorize:async()=>({allowed:true})}});
 await assert.rejects(()=>loader[KIND](job()),/read failed/);
 await assert.rejects(()=>run(fixture({createTask:async()=>{throw new PersistenceError(PERSISTENCE_CODES.UNAVAILABLE,'pool exhausted');}})),/pool exhausted/);
});

test('handlers refuse to be built without their dependencies',()=>{
 const ok={fundraisingRepository:{getGiftForJob(){}},crmRepository:{createTask(){},getTask(){}},moduleService:{authorize(){}}};
 assert.doesNotThrow(()=>createFundraisingJobHandlers(ok));
 for(const key of Object.keys(ok))assert.throws(()=>createFundraisingJobHandlers({...ok,[key]:undefined}),/required|module service/i,key);
 assert.throws(()=>createFundraisingJobHandlers({...ok,crmRepository:{createTask(){}}}),/required/i);
 assert.throws(()=>createFundraisingJobHandlers(),/required|module service/i);
});

// ---- worker composition ----

test('createProductionJobHandlers merges fundraising handlers only when a fundraising repository is supplied',()=>{
 const base={crmRepository:{processTaskReminder(){},createTask(){},getTask(){}},moduleService:{authorize(){}}};
 assert.deepEqual(Object.keys(createProductionJobHandlers(base)).sort(),['crm.task_reminder','platform.noop']);
 const merged=createProductionJobHandlers({...base,fundraisingRepository:{getGiftForJob(){}}});
 assert.deepEqual(Object.keys(merged).sort(),['crm.task_reminder',KIND,'platform.noop']);
 assert.ok(Object.isFrozen(merged));
});

test('the merged fundraising handler is gated by the module service like every other job',async()=>{
 const created=[];
 const handlers=createProductionJobHandlers({
  crmRepository:{processTaskReminder(){},getTask:async()=>{throw missing();},createTask:async input=>{created.push(input);return {};}},
  moduleService:{authorize:async({code})=>({allowed:code!=='fundraising'})},
  fundraisingRepository:{getGiftForJob:async()=>giftRow()}
 });
 assert.equal((await handlers[KIND](job())).reason,'module_suspended');
 assert.equal(created.length,0);
});

test('loadFundraisingRepository builds the repository from the tenant pool and job repository',async()=>{
 const tenantPool={tag:'pool'},jobRepository={tag:'jobs'},built=[],stub={tag:'repository'};
 const repo=await loadFundraisingRepository({tenantPool,jobRepository,importModule:async()=>({createFundraisingRepository:args=>{built.push(args);return stub;}})});
 assert.equal(repo,stub);assert.deepEqual(built,[{tenantPool,jobRepository,auditService:null}]);
});

test('loadFundraisingRepository tolerates only an absent repository module and logs it, never other failures',async()=>{
 const logs=[];
 const absent=Object.assign(new Error("Cannot find module '/app/server/production/fundraisingRepository.js' imported from /app/server/production/worker.js"),{code:'ERR_MODULE_NOT_FOUND'});
 assert.equal(await loadFundraisingRepository({tenantPool:{},jobRepository:{},importModule:async()=>{throw absent;},log:entry=>logs.push(entry)}),null);
 assert.equal(logs[0].event,'worker_fundraising_unavailable');
 const other=Object.assign(new Error("Cannot find module 'pg-nope' imported from /app/server/production/fundraisingRepository.js"),{code:'ERR_MODULE_NOT_FOUND'});
 await assert.rejects(()=>loadFundraisingRepository({tenantPool:{},jobRepository:{},importModule:async()=>{throw other;}}),/pg-nope/);
 await assert.rejects(()=>loadFundraisingRepository({tenantPool:{},jobRepository:{},importModule:async()=>{throw new SyntaxError('broken');}}),/broken/);
 await assert.rejects(()=>loadFundraisingRepository({tenantPool:{},jobRepository:{},importModule:async()=>({})}),/createFundraisingRepository/);
});

test('unclassified isolation and database audit permission failures propagate for retry',async()=>{
 for(const detail of [{},{pgCode:'42501'},{reason:'audit_context'}]){
  const failure=new PersistenceError(PERSISTENCE_CODES.ISOLATION,'audit unavailable',detail);
  await assert.rejects(()=>run(fixture({createTask:async()=>{throw failure;}})),error=>error===failure);
 }
});
