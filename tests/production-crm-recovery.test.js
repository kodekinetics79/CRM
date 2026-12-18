import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {probeStepRequirements,summarizeCertification} from '../scripts/crm-production-certify.mjs';

const run=(mode,extraEnv={})=>spawnSync(process.execPath,['scripts/crm-production-certify.mjs',mode],{cwd:new URL('../',import.meta.url),encoding:'utf8',env:{...process.env,...extraEnv}});

test('actual verifier and composed certification failure redact configured credentials',()=>{
 const canaryUrl='postgres://certify-canary-user:certify-canary-password@127.0.0.1:1/certify_canary';
 for(const [script,args] of [['scripts/postgres-verify.mjs',[]],['scripts/crm-production-certify.mjs',['--verify-postgres']]]){
  const result=spawnSync(process.execPath,[script,...args],{cwd:new URL('../',import.meta.url),encoding:'utf8',env:{...process.env,WIMBLO_VERIFY_PG_URL:canaryUrl}});
  const output=`${result.stdout}${result.stderr}`;
  assert.notEqual(result.status,0,script);
  assert.match(output,/no PostgreSQL server|PostgreSQL verification failed/i,script);
  assert.doesNotMatch(output,/certify-canary-user|certify-canary-password|certify_canary|postgres:\/\//i,script);
 }
});

test('the removed in-process recovery self-test is not an accepted certification mode',()=>{
 const result=run('--recovery-self-test');
 assert.equal(result.status,2);
 assert.match(result.stderr,/Unknown certification mode/);
 assert.doesNotMatch(result.stdout,/passed|digestMatch/);
 assert.doesNotMatch(readFileSync(new URL('../scripts/crm-production-certify.mjs',import.meta.url),'utf8'),/recoverySelfTest|structuredClone/);
});

test('certification plan separates local proof from provider proof and names the steps that need real infrastructure',()=>{
 const result=run('--plan');assert.equal(result.status,0,result.stderr||result.stdout);
 const plan=JSON.parse(result.stdout);
 assert.ok(plan.local.includes('npm run verify:postgres'),'the real backup/restore verifier must stay in the local plan');
 assert.ok(plan.local.includes('npm run test:discipline'));
 for(const command of ['npm run verify:postgres-boundaries','npm run test:postgres','npm run check:bundle-provenance'])assert.ok(plan.local.includes(command),`${command} is required for CRM certification`);
 for(const command of ['npm run verify:postgres-boundaries','npm run test:postgres'])assert.ok(plan.requiresInfrastructure.includes(command));
 assert.deepEqual(plan.external,['browser acceptance','configured deployment readiness','provider backup and restore','customer UAT and acceptance']);
 assert.ok(plan.requiresInfrastructure.length>=2);
 for(const command of plan.requiresInfrastructure)assert.ok(plan.local.includes(command),`${command} must be a local plan step`);
 assert.ok(plan.requiresInfrastructure.includes('npm run verify:postgres'));
});

test('a recovery step is skipped, never passed, when PostgreSQL is unreachable',async()=>{
 const unreachable=async()=>false;
 assert.equal(await probeStepRequirements('npm run verify:postgres',{},unreachable),'skipped-requires-postgres');
 assert.equal(await probeStepRequirements('npm run verify:postgres-foundation',{},unreachable),'skipped-requires-postgres');
 assert.equal(await probeStepRequirements('npm run build',{},unreachable),null,'steps without infrastructure needs are never skipped');
});

test('backup/restore verification also needs the object store and says so',async()=>{
 const onlyPostgres=async(host,port)=>port===57733;
 assert.equal(await probeStepRequirements('npm run verify:postgres',{},onlyPostgres),'skipped-requires-object-storage');
 assert.equal(await probeStepRequirements('npm run verify:postgres',{},async()=>true),null);
});

test('probes honour the same endpoint overrides the verifiers read, and real unreachable ports are detected',async()=>{
 const seen=[];
 await probeStepRequirements('npm run verify:postgres',{WIMBLO_VERIFY_PG_URL:'postgres://u:p@db.example.invalid:6543/x',WIMBLO_VERIFY_S3_ENDPOINT:'http://store.example.invalid:9100'},async(host,port)=>{seen.push(`${host}:${port}`);return true;});
 assert.deepEqual(seen,['db.example.invalid:6543','store.example.invalid:9100']);
 assert.equal(await probeStepRequirements('npm run verify:postgres',{WIMBLO_VERIFY_PG_URL:'postgres://u:p@127.0.0.1:1/x'}),'skipped-requires-postgres');
});

test('certification is only locally-certified when every step ran and passed',()=>{
 const passed=[{command:'npm test',status:'passed'},{command:'npm run verify:postgres',status:'passed'}];
 assert.deepEqual(summarizeCertification(passed),{status:'locally-certified',exitCode:0,steps:passed,externalEvidence:'not-observed'});
 const skipped=[{command:'npm test',status:'passed'},{command:'npm run verify:postgres',status:'skipped-requires-postgres'}];
 const incomplete=summarizeCertification(skipped);
 assert.equal(incomplete.status,'incomplete');
 assert.notEqual(incomplete.exitCode,0);
 assert.equal(incomplete.steps[1].status,'skipped-requires-postgres');
 const failed=summarizeCertification([{command:'npm test',status:'failed'},...skipped]);
 assert.equal(failed.status,'failed');
 assert.notEqual(failed.exitCode,0);
});

test('runbook names dedicated loopback infrastructure and cleanup without provider claims',()=>{
 const runbook=readFileSync(new URL('../docs/operations/WIMBLO-CRM-RUNBOOK.md',import.meta.url),'utf8');
 assert.match(runbook,/dedicated.*loopback PostgreSQL/i);
 assert.match(runbook,/S3-compatible.*MinIO/i);
 assert.match(runbook,/stop.*remove.*container/i);
 assert.match(runbook,/never.*provider/i);
});
