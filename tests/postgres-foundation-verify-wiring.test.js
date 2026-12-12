import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

// scripts/postgres-foundation-verify.mjs needs a loopback PostgreSQL 17 server and cannot run in a unit test. This test only
// reads its source, so the fundraising step group and its wiring cannot be deleted or renamed without a failing test.
// It proves nothing about whether those steps pass against a real database.
const SCRIPT=new URL('../scripts/postgres-foundation-verify.mjs',import.meta.url);
const source=readFileSync(SCRIPT,'utf8');

const FUNDRAISING_STEPS=[
 'fundraising pack: settings, modules, campaign, designations and a two-allocation gift are saved through the repository',
 'fundraising pack: an unbalanced allocation set is refused as INVALID inside the transaction and the pool connection survives',
 "fundraising pack: a second tenant cannot read the first tenant's gift",
 'fundraising pack: receipts are numbered R-00000001 then R-00000002',
 'fundraising pack: the acknowledgement job creates one task and reports replayed on the second run'
];

test('the verifier script is syntactically valid JavaScript',()=>{
 const result=spawnSync(process.execPath,['--check',SCRIPT.pathname],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
});

test('the verifier builds a fundraising repository the same way it builds the CRM repository',()=>{
 assert.match(source,/import \{createFundraisingRepository\} from '\.\.\/server\/production\/fundraisingRepository\.js';/);
 assert.match(source,/import \{createFundraisingReceiptService\} from '\.\.\/server\/production\/fundraisingReceipts\.js';/);
 assert.match(source,/createFundraisingRepository\(\{tenantPool,jobRepository:/);
 assert.match(source,/createFundraisingReceiptService\(\{tenantPool,moduleService\}\)/);
});

test('the fundraising repository is passed into the production job handlers so the acknowledgement handler runs',()=>{
 assert.match(source,/createProductionJobHandlers\(\{[^}]*fundraisingRepository[^}]*\}\)/);
 assert.match(source,/fundraising\.acknowledgement_task/);
 assert.match(source,/replayed===true/);
});

test('every fundraising pack step is a runStep with its exact title',()=>{
 for(const title of FUNDRAISING_STEPS){
  const quoted=title.includes("'")?`"${title}"`:`'${title}'`;
  assert.ok(source.includes(`runStep(${quoted},`),`missing step: ${title}`);
 }
});

test('the fundraising pack group runs before the final pass line and in the documented order',()=>{
 const positions=FUNDRAISING_STEPS.map(title=>source.indexOf(title));
 assert.ok(positions.every(index=>index>0),'a fundraising step is missing');
 assert.deepEqual([...positions].sort((a,b)=>a-b),positions,'fundraising steps are out of order');
 assert.ok(positions.at(-1)<source.indexOf("line('FOUNDATION VERIFICATION PASSED')"),'fundraising steps must run before the pass line');
});

test('the step group asserts the behaviours it is titled for',()=>{
 assert.match(source,/SET CONSTRAINTS ALL IMMEDIATE/,'the unbalanced check must run inside the transaction');
 assert.match(source,/PERSISTENCE_CODES\.INVALID,'unbalanced allocation/);
 assert.match(source,/R-00000001/);
 assert.match(source,/R-00000002/);
 assert.match(source,/approveReceiptProfile\(/);
 assert.match(source,/'fundraising'/,'the fundraising module must be enabled for the test tenant');
 assert.match(source,/getGift\(tenantB,/,'tenant B must try to read the first tenant gift');
});

test('the verifier follows SCHEMA_VERSION instead of a hardcoded migration number (a stale literal fails the real-database run for the wrong reason)',()=>{
 assert.doesNotMatch(source,/currentVersion===\d+/,'compare currentVersion with SCHEMA_VERSION');
 assert.doesNotMatch(source,/SCHEMA_VERSION===\d+/,'do not pin SCHEMA_VERSION to a literal');
 assert.doesNotMatch(source,/versions 1 through \d+/,'name the step from SCHEMA_VERSION');
});
