import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createTenantBackup,restoreTenantBackup,PersistenceError,PERSISTENCE_CODES} from '../server/persistence/index.js';

const KEY='e'.repeat(64);

async function referencedArchive(){
 const tenantId=randomUUID(),identityId=randomUUID();
 const repository={
  tenantId,kind:'fixture',
  async exportTenant(){return {format:'wimblo-persistence-tenant-dump',version:1,tenantId,tenantData:{crm_tasks:[{tenant_id:tenantId,owner_identity_id:identityId}]}};},
  async snapshotDigest(){return {tenantId,schemaVersion:22,collections:{},financial:{},totals:{},users:{},audit:{},settings:{},tenantData:{}};},
  async schemaVersion(){return 22;}
 };
 const backup=await createTenantBackup({repository,encryptionKey:KEY});
 return {...backup,tenantId,identityId};
}

test('control-plane repository outages remain unavailable errors and never open the restore target',async()=>{
 const fixture=await referencedArchive(),outage=new PersistenceError(PERSISTENCE_CODES.UNAVAILABLE,'Control repository is unavailable.');let factoryCalls=0;
 await assert.rejects(()=>restoreTenantBackup({
  archive:fixture.archive,encryptionKey:KEY,
  validateControlPlanePrerequisites:async()=>{throw outage;},
  createTargetRepository:()=>{factoryCalls++;throw new Error('target must remain closed');}
 }),error=>{
  assert.equal(error,outage);
  assert.equal(error.code,PERSISTENCE_CODES.UNAVAILABLE);
  return true;
 });
 assert.equal(factoryCalls,0);
});

test('authoritative missing identity or membership confirmation is an isolation refusal',async()=>{
 const fixture=await referencedArchive();let factoryCalls=0;
 await assert.rejects(()=>restoreTenantBackup({
  archive:fixture.archive,encryptionKey:KEY,
  validateControlPlanePrerequisites:async()=>({identityIds:[],membershipIdentityIds:[]}),
  createTargetRepository:()=>{factoryCalls++;throw new Error('target must remain closed');}
 }),error=>{
  assert.equal(error.code,PERSISTENCE_CODES.ISOLATION);
  assert.match(error.message,/identity|membership/i);
  return true;
 });
 assert.equal(factoryCalls,0);
});

test('fundraising actors require confirmed target identities and tenant memberships before restore',async()=>{
 const tenantId=randomUUID(),actors=Array.from({length:7},()=>randomUUID());
 const tenantData={
  fundraising_receipt_profiles:[{approved_by_identity_id:actors[0]}],
  fundraising_pledges:[{created_by_identity_id:actors[1]}],
  fundraising_gifts:[{recorded_by_identity_id:actors[2]}],
  fundraising_receipts:[{prepared_by_identity_id:actors[3],issued_by_identity_id:actors[4],voided_by_identity_id:actors[5]}],
  fundraising_events:[{actor_identity_id:actors[6]}]
 };
 const repository={tenantId,kind:'fixture',async exportTenant(){return {format:'wimblo-persistence-tenant-dump',version:1,tenantId,tenantData};},async snapshotDigest(){return {tenantId,schemaVersion:22};},async schemaVersion(){return 22;}};
 const {archive}=await createTenantBackup({repository,encryptionKey:KEY});let factoryCalls=0;
 await assert.rejects(()=>restoreTenantBackup({archive,encryptionKey:KEY,
  validateControlPlanePrerequisites:async required=>{
   assert.deepEqual(required.identityIds,[...actors].sort());
   assert.deepEqual(required.membershipIdentityIds,[...actors].sort());
   return {identityIds:actors,membershipIdentityIds:actors.slice(1)};
  },createTargetRepository:()=>{factoryCalls++;throw new Error('target must remain closed');}
 }),error=>error.code===PERSISTENCE_CODES.ISOLATION);
 assert.equal(factoryCalls,0);
});
