import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const workflow=read('.github/workflows/ci.yml');
const scripts=JSON.parse(read('package.json')).scripts;
const steps=[...workflow.matchAll(/^\s+- run:\s*(.+)$/gm)].map(match=>match[1].trim());
const indexOfStep=command=>steps.findIndex(step=>step===command||step.startsWith(`${command} `));
const runsScript=name=>indexOfStep(name==='test'?'npm test':`npm run ${name}`)>=0;

// Every gate-like npm script must be run by CI, or be exempted here with the reason. A new verify:/check:/test: script that
// is neither wired nor exempted fails this test, so a gate cannot be added to package.json and then quietly never run.
const EXEMPT={
 'test:production-foundation':'composite of steps CI runs individually (production tests, verify:postgres-foundation, test:discipline)',
 'check:production-foundation':'readiness report against a configured production runtime and operator evidence; not a build gate',
 'certify:production-foundation:local':'operator-run composite of the steps CI runs individually',
 'certify:crm:local':'operator-run composite of the steps CI runs individually'
};

test('every verify:, check:, and test script in package.json is run by CI or explicitly exempted',()=>{
 const gates=Object.keys(scripts).filter(name=>/^(?:verify|check|test)(?::|$)/.test(name));
 assert.ok(gates.length>=6,`expected to find the gate scripts, found ${gates.join(', ')}`);
 const unwired=gates.filter(name=>!runsScript(name)&&!(EXEMPT[name]));
 assert.deepEqual(unwired,[],`these package.json gates are never run by CI: ${unwired.join(', ')}`);
 for(const [name,reason] of Object.entries(EXEMPT)){
  assert.ok(name in scripts,`exemption for ${name} is stale: the script no longer exists`);
  assert.ok(reason.length>20,`exemption for ${name} needs a real reason`);
 }
});

test('CI runs the test discipline gate, the real PostgreSQL tests, and the real backup/restore verifier',()=>{
 for(const name of ['test:discipline','test:postgres','verify:postgres'])assert.ok(runsScript(name),`${name} must be a CI step`);
 assert.ok(scripts['test:postgres']?.includes('scripts/test-postgres.mjs'));
 assert.match(scripts['test:postgres'],/tests\/postgres\//,'test:postgres must target the PostgreSQL-only tests, which no other script runs');
});

test('CI builds the checked-out application before tests require built evaluator assets',()=>{
 const build=indexOfStep('npm run build'),tests=indexOfStep('npm test');
 assert.ok(build>=0,'CI must build the application.');
 assert.ok(tests>=0,'CI must run the complete test suite.');
 assert.ok(build<tests,'CI must build before tests start evaluator processes that serve dist.');
});

test('bundle provenance is checked after the build that produces dist',()=>{
 const build=indexOfStep('npm run build'),provenance=indexOfStep('npm run check:bundle-provenance');
 assert.ok(provenance>build&&build>=0,'the provenance check must run after the build');
 assert.equal(scripts['check:bundle-provenance'],'node scripts/check-bundle-provenance.mjs');
});

test('CI supplies the dedicated disposable PostgreSQL endpoint used by real foundation tests',()=>{
 assert.match(workflow,/services:\s*\n\s+postgres:/);
 assert.match(workflow,/image:\s*postgres:17-alpine/);
 assert.match(workflow,/POSTGRES_USER:\s*wimblo_admin/);
 assert.match(workflow,/POSTGRES_PASSWORD:\s*wimblo-foundation/);
 assert.match(workflow,/POSTGRES_DB:\s*wimblo_foundation/);
 assert.match(workflow,/127\.0\.0\.1:57733:5432/);
});

test('the harness PostgreSQL service matches the endpoint scripts/test-postgres.mjs and the tests/postgres files hard-code',()=>{
 const harness=read('scripts/test-postgres.mjs').match(/process\.env\.WIMBLO_PG_URL\|\|'postgres:\/\/([^:]+):([^@]+)@127\.0\.0\.1:(\d+)\/(\w+)'/);
 assert.ok(harness,'could not read the harness default URL');
 const [,user,password,port,database]=harness;
 assert.match(workflow,new RegExp(`POSTGRES_USER:\\s*${user}\\b`));
 assert.match(workflow,new RegExp(`POSTGRES_PASSWORD:\\s*${password}\\b`));
 assert.match(workflow,new RegExp(`POSTGRES_DB:\\s*${database}\\b`));
 assert.match(workflow,new RegExp(`127\\.0\\.0\\.1:${port}:5432`));
 assert.equal(read('tests/postgres/harness/preload.mjs').includes(`@127.0.0.1:${port}/${database}`),true,'preload default must agree with the harness script');
});

test('the backup/restore verifier gets the PostgreSQL and MinIO endpoints it reads, derived from the script',()=>{
 const verifier=read('scripts/postgres-verify.mjs');
 const endpoint=verifier.match(/WIMBLO_VERIFY_S3_ENDPOINT\|\|'http:\/\/127\.0\.0\.1:(\d+)'/)?.[1];
 const accessKey=verifier.match(/WIMBLO_VERIFY_S3_ACCESS_KEY\|\|'([^']+)'/)?.[1];
 const secretKey=verifier.match(/WIMBLO_VERIFY_S3_SECRET_KEY\|\|'([^']+)'/)?.[1];
 assert.ok(endpoint&&accessKey&&secretKey,'could not read the verifier defaults');
 assert.match(workflow,new RegExp(`MINIO_ROOT_USER=${accessKey}\\b`));
 assert.match(workflow,new RegExp(`MINIO_ROOT_PASSWORD=${secretKey}\\b`));
 assert.match(workflow,new RegExp(`--address ["']?127\\.0\\.0\\.1:${endpoint}\\b`));
 assert.match(workflow,/WIMBLO_VERIFY_PG_URL:\s*postgres:\/\/wimblo_admin:wimblo-foundation@127\.0\.0\.1:57733\//,'verify:postgres must be pointed at the CI PostgreSQL service');
 const minio=workflow.indexOf('MINIO_ROOT_USER'),verify=workflow.indexOf('npm run verify:postgres\n');
 assert.ok(minio>=0&&verify>minio,'MinIO must be started before verify:postgres runs');
});

test('the real MinIO verification service comes from a checksum-pinned official release, not a removed mutable Docker image',()=>{
 const digest='7c5bd8512c6e966455b1d198209358b2d191c77a83ab377c4073281065fb855f';
 const release='https://github.com/minio/minio/releases/download/RELEASE.2025-09-07T16-13-09Z/minio.linux-amd64.RELEASE.2025-09-07T16-13-09Z';
 const verifier=read('scripts/postgres-verify.mjs');
 assert.ok(workflow.includes(release)&&verifier.includes(release),'CI and local instructions use the same official release asset');
 assert.ok(workflow.includes(digest)&&verifier.includes(digest),'CI and local instructions pin the published SHA-256 digest');
 const check=workflow.indexOf('sha256sum --check -'),server=workflow.indexOf('"$dir/minio" server');
 assert.ok(workflow.indexOf(release)<check&&check<server,'check downloaded bytes before starting the service');
 assert.doesNotMatch(workflow,/minio\/minio:latest/);
 assert.match(workflow,/127\.0\.0\.1:57734\/minio\/health\/ready/);
 assert.match(workflow,/^      - run: npm run verify:postgres\s*$/m,'the live verifier remains an unconditional step');
});

test('the job timeout leaves room for the added PostgreSQL steps',()=>{
 assert.ok(Number(workflow.match(/timeout-minutes:\s*(\d+)/)?.[1])>=20);
});

test('legacy DDL collation test runs on a glibc PostgreSQL service with an explicit non-C locale',()=>{
 const service=workflow.match(/\n      postgres-harness:\s*\n([\s\S]*?)\n    steps:/)?.[1];
 assert.ok(service,'the independent legacy harness service must exist');
 assert.match(service,/image:\s*postgres:17-bookworm/);
 assert.match(service,/POSTGRES_INITDB_ARGS:\s*["']?--locale=en_US\.utf8/);
});
