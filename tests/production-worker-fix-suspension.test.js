import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createProductionJobHandlers} from '../server/production/worker.js';

const tenantId=randomUUID(),taskId=randomUUID(),jobId=randomUUID();
const job=()=>({tenantId,jobId,kind:'crm.task_reminder',payload:{taskId,expectedTaskVersion:3}});

function fixture(state){
 const authorized=[],processed=[];
 const moduleService={async authorize(input){authorized.push(input);return {allowed:state==='enabled',state,code:input.code,action:input.action};}};
 const crmRepository={async processTaskReminder(input){processed.push(input);return {outcome:'delivered',taskId};}};
 return {authorized,processed,handlers:createProductionJobHandlers({crmRepository,moduleService})};
}

test('CRM reminder job is authorized against the core module job capability before any write',async()=>{
 const f=fixture('enabled');
 await f.handlers['crm.task_reminder'](job());
 assert.deepEqual(f.authorized,[{tenantId,code:'core',action:'job'}]);
 assert.deepEqual(f.processed,[{tenantId,taskId,expectedTaskVersion:3,jobId}]);
});

for(const state of ['suspended','retiring','disabled']){
 test(`CRM reminder job is suppressed with module_suspended and performs no writes while the module is ${state}`,async()=>{
  const f=fixture(state);
  const result=await f.handlers['crm.task_reminder'](job());
  assert.deepEqual(result,{outcome:'suppressed',reason:'module_suspended',taskId});
  assert.equal(f.processed.length,0,'processTaskReminder must not run for a suspended module');
 });
}

test('a module authorization failure is not swallowed so the job is retried rather than lost',async()=>{
 const handlers=createProductionJobHandlers({crmRepository:{async processTaskReminder(){throw new Error('must not run');}},moduleService:{async authorize(){throw new Error('control plane unavailable');}}});
 await assert.rejects(()=>handlers['crm.task_reminder'](job()),/control plane unavailable/);
});

test('job handlers refuse to be built without a module service so suspension cannot be bypassed by omission',()=>{
 assert.throws(()=>createProductionJobHandlers({crmRepository:{async processTaskReminder(){}}}),/module service/i);
});

test('platform.noop is not gated by the module service',async()=>{
 const f=fixture('suspended');
 await f.handlers['platform.noop'](job());
 assert.equal(f.authorized.length,0);
});
