import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createTenantBackup,restoreTenantBackup,PersistenceError,PERSISTENCE_CODES} from '../server/persistence/index.js';

const KEY='e'.repeat(64);

async function referencedArchive(table='crm_tasks',column='owner_identity_id'){
 const tenantId=randomUUID(),identityId=randomUUID();
 const repository={
  tenantId,kind:'fixture',
  async exportTenant(){return {format:'wimblo-persistence-tenant-dump',version:1,tenantId,tenantData:{[table]:[{tenant_id:tenantId,[column]:identityId}]}};},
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

test('document-only scan and revision actors require tenant memberships before opening a restore target',async()=>{
 for(const table of ['crm_document_scans','crm_document_revisions']){
  const fixture=await referencedArchive(table,'actor_identity_id');let validated=false,opened=false;
  await assert.rejects(()=>restoreTenantBackup({archive:fixture.archive,encryptionKey:KEY,
   validateControlPlanePrerequisites:async required=>{validated=true;assert.deepEqual(required.identityIds,[fixture.identityId]);assert.deepEqual(required.membershipIdentityIds,[fixture.identityId]);return {identityIds:[fixture.identityId],membershipIdentityIds:[]};},
   createTargetRepository:()=>{opened=true;throw new Error('target must stay closed');}
  }),e=>e.code===PERSISTENCE_CODES.ISOLATION);
  assert.equal(validated,true,table);assert.equal(opened,false,table);
 }
});
