import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {runWorker,createTenantIdCache} from '../server/production/worker.js';

const leased=tenantId=>({tenantId,jobId:randomUUID(),kind:'work.run',idempotencyKey:randomUUID(),payload:{},version:2,attempts:1,maxAttempts:5,state:'leased',leaseOwner:'w'});

test('tenant id cache hits the source once per TTL window and refreshes after expiry',async()=>{
 let instant=1_000,calls=0;const cache=createTenantIdCache(async()=>{calls++;return ['a','b','a'];},{ttlMs:5_000,now:()=>instant});
 assert.deepEqual(await cache(),['a','b']);assert.deepEqual(await cache(),['a','b']);instant+=4_999;await cache();
 assert.equal(calls,1);instant+=1;await cache();assert.equal(calls,2);
});

test('tenant id cache shares one in-flight load between concurrent callers and does not cache failures',async()=>{
 let calls=0,fail=true;const cache=createTenantIdCache(async()=>{calls++;await Promise.resolve();if(fail)throw new Error('control plane down');return ['a'];},{ttlMs:5_000,now:()=>0});
 await Promise.all([cache(),cache()].map(p=>p.then(()=>assert.fail('should reject'),e=>assert.match(e.message,/control plane down/))));
 assert.equal(calls,1);fail=false;assert.deepEqual(await cache(),['a']);assert.equal(calls,2);
});

test('tenant id cache accepts a static iterable and validates it like the uncached path',async()=>{
 assert.deepEqual(await createTenantIdCache(['a','a','b'],{ttlMs:1_000,now:()=>0})(),['a','b']);
 await assert.rejects(()=>createTenantIdCache(()=>5,{ttlMs:1_000,now:()=>0})(),/iterable/);
});

test('idle worker queries the control plane once per TTL and claims each tenant once per idle poll',async()=>{
 const controller=new AbortController(),sleeps=[];let listCalls=0,claims=0,instant=0;
 const repository={async claim(){claims++;return [];},async complete(){},async retry(){}};
 const sleepFn=async ms=>{sleeps.push(ms);instant+=ms;if(sleeps.length>=12)controller.abort();};
 await runWorker({repository,handlers:{'work.run':async()=>{}},signal:controller.signal,tenantIds:async()=>{listCalls++;return ['t1','t2'];},sleepFn,now:()=>instant,tenantCacheTtlMs:5_000});
 assert.ok(sleeps.every(ms=>ms===1_000),`idle sleeps must default to 1000ms, got ${sleeps}`);
 assert.equal(listCalls,3,'12 idle seconds with a 5 s TTL need 3 control-plane reads, not 12');
 assert.equal(claims,24);
});

test('worker polls fast only right after a job was found, then backs off to the idle interval',async()=>{
 const controller=new AbortController(),sleeps=[];let served=false;
 const repository={async claim(){if(!served){served=true;return [leased('t1')];}return [];},async complete(){},async retry(){}};
 const sleepFn=async ms=>{sleeps.push(ms);if(sleeps.length>=3)controller.abort();};
 await runWorker({repository,handlers:{'work.run':async()=>{}},signal:controller.signal,tenantIds:['t1'],sleepFn,pollIntervalMs:1_000,busyPollIntervalMs:50,now:()=>0});
 assert.deepEqual(sleeps,[50,1_000,1_000]);
});

test('worker still validates poll interval bounds',async()=>{
 const base={repository:{async claim(){return [];},async complete(){},async retry(){}},handlers:{'work.run':async()=>{}},signal:new AbortController().signal,tenantIds:[]};
 await assert.rejects(()=>runWorker({...base,pollIntervalMs:0}),/poll interval/);
 await assert.rejects(()=>runWorker({...base,busyPollIntervalMs:60_001}),/poll interval/);
});
