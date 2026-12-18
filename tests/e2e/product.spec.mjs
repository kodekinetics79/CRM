import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {validateCoreEvidence} from './core-evidence.mjs';

const run=promisify(execFile);
const options={cwd:new URL('../../',import.meta.url),timeout:240_000,maxBuffer:2*1024*1024};
const marker='PRODUCT_E2E_RESULT ';
function evidence(stdout){
 const line=stdout.split('\n').find(line=>line.startsWith(marker));
 assert.ok(line,'Browser launch/preflight alone is not product journey evidence');
 const result=JSON.parse(line.slice(marker.length));
 assert.equal(result.mode,'journey');
 assert.equal(result.scope,'admitted-core');
 assert.equal(result.cleanup,true);
 assert.deepEqual(result.excluded,['sales','fundraising','grants','marketing','volunteer','other capability packs']);
 for(const name of ['desktop','mobile']){
  const journey=result.journeys.find(item=>item.viewport===name);
  assert.ok(journey,`Missing ${name} browser journey`);
  for(const key of ['passwordLogin','mfaLogin','createParty','reloadPersistence','databasePersistence','auditActor','viewerRead','viewerWriteDenied','logout','noOverflow'])assert.equal(journey[key],true,`${name}: missing ${key}`);
  assert.match(journey.partyId,/^[a-f0-9-]{36}$/);
 }
 return result;
}

test('preflight is explicitly not journey evidence, including the legacy evidence-check alias',async()=>{
 for(const flag of ['--check','--evidence-check']){
  const {stdout}=await run(process.execPath,['scripts/product-e2e.mjs',flag],{...options,env:{...process.env,PRODUCT_E2E_CHECK_ONLY:'1'}});
  assert.match(stdout,/preflight only/i);
  assert.throws(()=>evidence(stdout),/not product journey evidence/);
 }
});

test('a launch-only result or refused database cannot be reported as a completed journey',async()=>{
 assert.throws(()=>evidence(marker+JSON.stringify({mode:'journey',scope:'admitted-core',cleanup:true,excluded:['sales','fundraising','grants','marketing','volunteer','other capability packs'],journeys:[]})),/Missing desktop browser journey/);
 await assert.rejects(()=>run(process.execPath,['scripts/product-e2e.mjs'],{...options,env:{...process.env,PRODUCT_E2E_CHECK_ONLY:'0',WIMBLO_FOUNDATION_VERIFY_PG_URL:'postgres://local:local@127.0.0.2:57733/local'}}),error=>{
  assert.equal(error.code,1);
  assert.match(error.stderr,/refuses a nonlocal PostgreSQL host/);
  assert.throws(()=>evidence(error.stdout),/not product journey evidence/);
  return true;
 });
});

test('admitted core: real PostgreSQL, production browser login, writes, reload and viewer denial at desktop/mobile',async()=>{
 // An inherited check-only setting must never turn npm test:e2e into a launch-only pass.
 const {stdout,stderr}=await run(process.execPath,['scripts/product-e2e.mjs'],{...options,env:{...process.env,PRODUCT_E2E_CHECK_ONLY:'0'}});
 const result=evidence(stdout);
 console.log(JSON.stringify(result));
 assert.doesNotMatch(stderr,/Product E2E failed/);
});

test('expanded core workflows: persisted work, reports, imports and tenant security at desktop/mobile',async()=>{
 const {stdout,stderr}=await run(process.execPath,['scripts/product-e2e.mjs','--core-acceptance'],{...options,timeout:360_000,env:{...process.env,PRODUCT_E2E_CHECK_ONLY:'0'}});
 const line=stdout.split('\n').find(line=>line.startsWith('CORE_ACCEPTANCE_RESULT '));
 assert.ok(line,'Expanded workflows require their own executed evidence');
 const result=validateCoreEvidence(JSON.parse(line.slice('CORE_ACCEPTANCE_RESULT '.length)));
 console.log(JSON.stringify(result));assert.doesNotMatch(stderr,/Product E2E failed/);
});

test('typed relationship links: actual create, date lifecycle, conflict recovery and role isolation at desktop/mobile',async()=>{
 const {stdout,stderr}=await run(process.execPath,['scripts/product-e2e.mjs','--core-links'],{...options,timeout:360_000,env:{...process.env,PRODUCT_E2E_CHECK_ONLY:'0'}});
 const line=stdout.split('\n').find(line=>line.startsWith('CORE_LINKS_RESULT '));assert.ok(line,'Typed links require executed browser evidence');
 const result=JSON.parse(line.slice('CORE_LINKS_RESULT '.length));assert.equal(result.mode,'journey');assert.equal(result.scope,'core-relationship-links');assert.equal(result.cleanup,true);
 for(const viewport of ['desktop','mobile']){
  const row=result.journeys.find(item=>item.viewport===viewport);assert.ok(row,viewport);
  for(const key of ['create','reload','incomingOutgoing','endReactivate','staleReviewRetry','duplicateActiveConflict','scheduledEnd','databaseAudit','viewerRead','viewerWriteDenied','noOverflow'])assert.equal(row[key],true,`${viewport}: ${key}`);
 }
 assert.equal(result.journeys.find(item=>item.viewport==='mobile').crossTenant,true);console.log(JSON.stringify(result));assert.doesNotMatch(stderr,/Product E2E failed/);
});

test('private documents: actual encrypted MinIO revisions, policy, downloads and quarantine at desktop/mobile',async()=>{
 const {stdout,stderr}=await run(process.execPath,['scripts/product-e2e.mjs','--core-documents'],{...options,timeout:360_000,env:{...process.env,PRODUCT_E2E_CHECK_ONLY:'0'}});
 const line=stdout.split('\n').find(line=>line.startsWith('CORE_DOCUMENTS_RESULT '));assert.ok(line,'Private documents require executed browser evidence');
 const result=JSON.parse(line.slice('CORE_DOCUMENTS_RESULT '.length));assert.equal(result.mode,'journey');assert.equal(result.scope,'core-private-documents');assert.equal(result.storage,'real-local-MinIO');assert.equal(result.cleanup,true);assert.equal(result.malwareDetectionCertified,false);
 for(const viewport of ['desktop','mobile']){
  const row=result.journeys.find(item=>item.viewport===viewport);assert.ok(row,viewport);
  for(const key of ['upload','revisionHistory','exactDownloads','invalidDraftRetained','staleDraftRetry','accessPolicy','retentionAndHold','historicalRestriction','viewerDenied','encryptedProviderBytes','eicarQuarantined','noOverflow'])assert.equal(row[key],true,`${viewport}: ${key}`);
  assert.equal(row.malwareDetectionCertified,false);
 }
 assert.equal(result.journeys.find(item=>item.viewport==='mobile').crossTenant,true);console.log(JSON.stringify(result));assert.doesNotMatch(stderr,/Product E2E failed/);
});


test('task details: actual edits, reassignment, durable scheduling and conflicts at desktop/mobile',async()=>{
 const {stdout,stderr}=await run(process.execPath,['scripts/product-e2e.mjs','--core-tasks'],{...options,timeout:360_000,env:{...process.env,PRODUCT_E2E_CHECK_ONLY:'0'}});
 const line=stdout.split('\n').find(line=>line.startsWith('CORE_TASKS_RESULT '));assert.ok(line,'Task details require executed browser evidence');
 const result=JSON.parse(line.slice('CORE_TASKS_RESULT '.length));assert.equal(result.mode,'journey');assert.equal(result.scope,'core-task-workflows');assert.equal(result.cleanup,true);
 for(const viewport of ['desktop','mobile']){
  const row=result.journeys.find(item=>item.viewport===viewport);assert.ok(row,viewport);
  for(const key of ['advancedEdit','reassignment','exactIso','nullClearing','staleReviewRetry','persistedReload','viewerReadOnly','noOverflow'])assert.equal(row[key],true,`${viewport}: ${key}`);
  assert.equal(row.viewerWriteStatus,403);assert.equal(row.taskAuditEvents,8);assert.equal(row.reminderDeliveryExecuted,false);
  assert.deepEqual(row.statuses,['open','in_progress','completed','cancelled']);assert.equal(row.durableReminder.state,'ready');
  assert.ok(row.axe.length>=2);for(const audit of row.axe)assert.equal(audit.violations,0);
 }
 assert.equal(result.journeys.find(item=>item.viewport==='mobile').crossTenant,true);console.log(JSON.stringify(result));assert.doesNotMatch(stderr,/Product E2E failed/);
});
