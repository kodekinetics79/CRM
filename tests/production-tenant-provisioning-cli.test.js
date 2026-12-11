import test from 'node:test';
import assert from 'node:assert/strict';

const URL_WITH_SECRET='postgresql://wimblo_migration_owner:migration-secret@db.example.test/neondb?sslmode=verify-full';
const SESSION_SECRET='a-synthetic-session-secret-of-sufficient-length';
const validEnv=(overrides={})=>({
 NODE_ENV:'production',PROVISION_CONFIRM:'PROVISION_TENANT',MIGRATION_DATABASE_URL:URL_WITH_SECRET,SESSION_SECRET,
 PROVISION_TENANT_NAME:'Riverside Food Bank',PROVISION_TENANT_SLUG:'riverside-food-bank',PROVISION_OWNER_EMAIL:'Director@Riverside.example',
 PROVISION_DATABASE_REGION:'us-east-1',PROVISION_STORAGE_REGION:'us-east-1',PROVISION_OPERATOR_IDENTITY_ID:'00000000-0000-4000-8000-0000000000a1',
 PROVISION_OPERATOR_LABEL:'ops-test',...overrides
});
const load=()=>import('../scripts/provision-tenant.mjs');
const harness=()=>{
 const seen={pools:[],provision:[],closed:0,out:[]};
 return {seen,deps:{
  poolFactory:config=>{seen.pools.push(config);return {withAdminSession:async()=>{},end:async()=>{seen.closed++;}};},
  provision:async args=>{seen.provision.push(args);return {created:true,tenantId:'t1',slug:args.input.slug,ownerInvitation:{invitationId:'i1',token:'secret.token',expiresAt:'2026-12-08T10:00:00.000Z'}};},
  write:text=>seen.out.push(text)
 }};
};

test('the CLI maps environment variables to a provisioning call, closes its pool and prints the result once',async()=>{
 const {runProvisionTenantCli}=await load(),{seen,deps}=harness();
 const result=await runProvisionTenantCli({env:validEnv({PROVISION_DISPLAY_TIMEZONE:'America/Toronto',PROVISION_DEFAULT_CURRENCY:'CAD',PROVISION_IDEMPOTENCY_KEY:'op-request-0001'}),...deps});
 assert.equal(result.created,true);assert.equal(seen.closed,1);assert.equal(seen.pools[0].connectionString,URL_WITH_SECRET);assert.equal(seen.pools[0].max,1);
 const call=seen.provision[0];
 assert.deepEqual(call.input,{tenantName:'Riverside Food Bank',slug:'riverside-food-bank',ownerEmail:'Director@Riverside.example',databaseRegion:'us-east-1',storageRegion:'us-east-1',displayTimezone:'America/Toronto',defaultCurrency:'CAD',idempotencyKey:'op-request-0001'});
 assert.deepEqual(call.actor,{identityId:'00000000-0000-4000-8000-0000000000a1',label:'ops-test'});
 assert.equal(typeof call.invitationSecret,'string');assert.notEqual(call.invitationSecret,SESSION_SECRET,'the signing secret is derived, not the session secret itself');
 assert.equal(seen.out.length,1);assert.equal(JSON.parse(seen.out[0]).ownerInvitation.token,'secret.token');
 assert.equal(seen.out[0].includes(URL_WITH_SECRET)||seen.out[0].includes('migration-secret')||seen.out[0].includes(SESSION_SECRET),false);
});

test('the CLI refuses without the exact confirmation or production mode, before opening any pool',async()=>{
 const {runProvisionTenantCli}=await load();
 for(const env of [validEnv({PROVISION_CONFIRM:'yes'}),validEnv({NODE_ENV:'development'}),validEnv({MIGRATION_DATABASE_URL:'postgresql://u:p@h/db'}),validEnv({MIGRATION_DATABASE_URL:undefined}),validEnv({PROVISION_TENANT_SLUG:undefined})]){
  const {seen,deps}=harness();
  await assert.rejects(()=>runProvisionTenantCli({env,...deps}));
  assert.equal(seen.pools.length,0);assert.equal(seen.provision.length,0);assert.equal(seen.out.length,0);
 }
});

test('the CLI closes the pool and does not leak connection settings when provisioning fails',async()=>{
 const {runProvisionTenantCli}=await load(),{seen,deps}=harness();
 await assert.rejects(()=>runProvisionTenantCli({env:validEnv(),...deps,provision:async()=>{throw new Error(`connect failed for ${URL_WITH_SECRET}`);}}),error=>!error.message.includes('migration-secret')&&!error.message.includes(URL_WITH_SECRET));
 assert.equal(seen.closed,1);assert.equal(seen.out.length,0);
});

test('the CLI works without a session secret when only the provisioning input is supplied for an existing owner',async()=>{
 const {runProvisionTenantCli}=await load(),{seen,deps}=harness();
 await runProvisionTenantCli({env:validEnv({SESSION_SECRET:undefined,PROVISION_OPERATOR_IDENTITY_ID:undefined}),...deps});
 assert.equal(seen.provision[0].invitationSecret,null);assert.equal(seen.provision[0].actor.identityId,null);
});
