import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {applyMigrations,applicationRoleGrants,createPostgresPool,PERSISTENCE_CODES} from '../../server/persistence/index.js';
import {createCrmRepository} from '../../server/production/crmRepository.js';
import {createSensitiveAuditService} from '../../server/production/sensitiveAuditService.js';
import {runWithAuditSession} from '../../server/production/auditContext.js';

const BASE=process.env.WIMBLO_FOUNDATION_VERIFY_PG_URL||'postgres://wimblo_admin:wimblo-foundation@127.0.0.1:57733/wimblo_foundation';
const identifier=value=>{assert.match(value,/^[a-z_][a-z0-9_]{0,62}$/);return `"${value}"`;};
const NOW='2026-12-18T12:00:00.000Z',clock=()=>new Date(NOW);

// Same isolated owner/runtime-role pattern as the integration fixtures; never use the base database for business writes.
async function fixture(t){
 const base=new URL(BASE);
 assert.ok(['postgres:','postgresql:'].includes(base.protocol));
 assert.equal(base.hostname,'127.0.0.1','Relationship tests require canonical loopback PostgreSQL');
 assert.equal(base.port,'57733');
 assert.equal(base.search,'','Connection query overrides are refused');
 const stamp=`${process.pid}_${randomBytes(6).toString('hex')}`,database=`wimblo_rel_${stamp}`;
 const ownerRole=`wimblo_rel_o_${stamp}`,tenantRole=`wimblo_rel_t_${stamp}`,password=randomBytes(24).toString('hex');
 const admin=createPostgresPool({connectionString:base.toString(),max:1,acquireAttempts:1,connectionTimeoutMs:3000});
 const pools=[],createdRoles=[];let databaseCreated=false;
 t.after(async()=>{
  const errors=[],attempt=async action=>{try{await action();}catch(error){errors.push(error);}};
  for(const pool of pools.reverse())await attempt(()=>pool.end());
  if(databaseCreated)await attempt(()=>admin.withAdminSession(s=>s.query(`DROP DATABASE ${identifier(database)} WITH (FORCE)`)));
  for(const role of createdRoles.reverse())await attempt(()=>admin.withAdminSession(s=>s.query(`DROP ROLE ${identifier(role)}`)));
  await attempt(()=>admin.end());
  if(errors.length)throw new AggregateError(errors,`Relationship fixture cleanup failed: ${database}`);
 });
 await admin.withAdminSession(async s=>{
  for(const [role,rls] of [[ownerRole,'BYPASSRLS'],[tenantRole,'NOBYPASSRLS']]){
   await s.query(`CREATE ROLE ${identifier(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE ${rls} PASSWORD '${password}'`);
   createdRoles.push(role);
  }
  await s.query(`CREATE DATABASE ${identifier(database)} OWNER ${identifier(ownerRole)}`);databaseCreated=true;
 });
 const poolFor=role=>{
  const url=new URL(base);url.pathname=`/${database}`;url.username=role;url.password=password;
  const pool=createPostgresPool({connectionString:url.toString(),max:2,acquireAttempts:1,connectionTimeoutMs:3000});pools.push(pool);return pool;
 };
 const owner=poolFor(ownerRole),tenantPool=poolFor(tenantRole);
 await owner.withAdminSession(async s=>{await applyMigrations(s);for(const grant of applicationRoleGrants(tenantRole))await s.query(grant);});
 const auditService=createSensitiveAuditService({tenantPool,clock}),repository=createCrmRepository({tenantPool,auditService,clock});
 const world=async()=>{
  const w={tenantId:randomUUID(),actorIdentityId:randomUUID(),otherIdentityId:randomUUID()};
  await owner.withAdminSession(async s=>{
   await s.query("INSERT INTO tenants(tenant_id,name,residency_profile,database_region,storage_region) VALUES($1,'Relationship lifecycle test','us-ca','us-east-1','us-east-1')",[w.tenantId]);
   for(const identity of [w.actorIdentityId,w.otherIdentityId]){
    await s.query("INSERT INTO wimblo_platform.global_identities(identity_id,normalized_email,display_name,password_hash) VALUES($1,$2,'Relationship actor','test-only')",[identity,`${identity}@example.invalid`]);
    await s.query("INSERT INTO wimblo_platform.memberships(membership_id,tenant_id,identity_id,role,status) VALUES($1,$2,$3,'staff','active')",[randomUUID(),w.tenantId,identity]);
   }
  });
  w.context={tenantId:w.tenantId,identityId:w.actorIdentityId,tenant:{status:'active'},membership:{status:'active',role:'staff'}};
  w.input={tenantId:w.tenantId,actorIdentityId:w.actorIdentityId};
  w.run=fn=>runWithAuditSession(w.context,fn);
  const person=await w.run(()=>repository.createPerson({...w.input,displayName:'Relationship Person',firstName:'Relationship',lastName:'Person'}));
  const organization=await w.run(()=>repository.createOrganization({...w.input,displayName:'Relationship Organization',legalName:'Relationship Organization'}));
  w.edge={...w.input,fromPartyId:person.partyId,toPartyId:organization.partyId,type:'employee',effectiveFrom:'2024-02-29'};
  return w;
 };
 // Owner reads are independent of runtime filtering and expose any unintended cross-tenant writes.
 const snapshot=(tenantId,relationshipId)=>owner.withAdminSession(async s=>{
  const values=[tenantId,relationshipId];
  const relationship=(await s.query('SELECT * FROM relationships WHERE tenant_id=$1 AND relationship_id=$2',values)).rows;
  const events=(await s.query("SELECT * FROM party_events WHERE tenant_id=$1 AND target_type='relationship' AND target_id=$2 ORDER BY event_id",values)).rows;
  const audit=(await s.query("SELECT * FROM wimblo_platform.sensitive_audit WHERE tenant_id=$1 AND target_type='relationship' AND target_id=$2 ORDER BY audit_id",values)).rows;
  return {relationship,events,audit};
 });
 return {owner,tenantPool,repository,world,snapshot};
}

test('relationship lifecycle preserves PostgreSQL tenant, version and transactional history boundaries',async t=>{
 const f=await fixture(t),repo=f.repository;

 await t.test('end and reactivate retain trusted actor, reasons, dates and matching sensitive audit',async()=>{
  const w=await f.world(),created=await w.run(()=>repo.createRelationship(w.edge));
  assert.equal(created.effectiveFrom,'2024-02-29','POST creation returns a calendar string, not a timestamp');
  assert.equal(created.effectiveTo,null);
  const endReason='Employment ended after the agreed term',resumeReason='Employment resumed after a reviewed correction';
  const ended=await w.run(()=>repo.updateRelationship({...w.input,relationshipId:created.relationshipId,expectedVersion:1,status:'ended',effectiveTo:'2026-12-01',reason:endReason}));
  assert.equal(ended.version,2);assert.equal(ended.status,'ended');assert.equal(ended.effectiveTo,'2026-12-01');
  const [listedEnded]=await repo.listRelationships(w.tenantId,{partyId:w.edge.fromPartyId});
  assert.equal(listedEnded.relationshipId,created.relationshipId);
  assert.equal(listedEnded.effectiveFrom,'2024-02-29','GET listing preserves the start calendar string');
  assert.equal(listedEnded.effectiveTo,'2026-12-01','GET listing preserves the end calendar string');
  const reopened=await w.run(()=>repo.updateRelationship({...w.input,relationshipId:created.relationshipId,expectedVersion:2,status:'active',effectiveTo:null,reason:resumeReason}));
  assert.equal(reopened.version,3);assert.equal(reopened.status,'active');assert.equal(reopened.effectiveTo,null);assert.equal(reopened.effectiveFrom,'2024-02-29');
  const saved=await f.snapshot(w.tenantId,created.relationshipId);
  assert.equal(saved.relationship.length,1);assert.equal(saved.relationship[0].version,3);assert.equal(saved.relationship[0].status,'active');assert.equal(saved.relationship[0].effective_to,null);
  assert.equal(saved.events.length,3);assert.equal(saved.audit.length,3);
  const changes=saved.events.filter(e=>e.action==='relationship.updated').sort((a,b)=>a.details.toVersion-b.details.toVersion);
  assert.deepEqual(changes.map(e=>e.details),[
   {reason:endReason,fromStatus:'active',toStatus:'ended',fromEffectiveTo:null,toEffectiveTo:'2026-12-01',fromVersion:1,toVersion:2},
   {reason:resumeReason,fromStatus:'ended',toStatus:'active',fromEffectiveTo:'2026-12-01',toEffectiveTo:null,fromVersion:2,toVersion:3}
  ]);
  for(const event of saved.events){
   assert.equal(event.actor_identity_id,w.actorIdentityId);assert.equal(event.tenant_id,w.tenantId);assert.equal(event.at.toISOString(),NOW);
   const matching=saved.audit.filter(a=>a.details.eventId===event.event_id);
   assert.equal(matching.length,1);assert.equal(matching[0].actor_identity_id,w.actorIdentityId);assert.equal(matching[0].tenant_id,w.tenantId);
   assert.equal(matching[0].action,`access.${event.action}`);assert.deepEqual(matching[0].details.sourceDetails,event.details);
  }
 });

 await t.test('creating an ended relationship returns both date strings unchanged through creation and listing',async()=>{
  const w=await f.world();
  const created=await w.run(()=>repo.createRelationship({...w.edge,status:'ended',effectiveTo:'2026-12-01'}));
  const listed=await repo.listRelationships(w.tenantId,{partyId:w.edge.fromPartyId});
  assert.equal(listed.length,1);assert.equal(listed[0].relationshipId,created.relationshipId);
  for(const row of [created,listed[0]]){
   assert.equal(row.effectiveFrom,'2024-02-29');assert.equal(row.effectiveTo,'2026-12-01');assert.equal(row.status,'ended');
  }
 });

 await t.test('stale and cross-tenant requests leave both relationship and audit history unchanged',async()=>{
  const w=await f.world(),other=await f.world();
  const edge=await w.run(()=>repo.createRelationship(w.edge)),foreign=await other.run(()=>repo.createRelationship(other.edge));
  const end={...w.input,relationshipId:edge.relationshipId,expectedVersion:1,status:'ended',effectiveTo:'2026-12-01',reason:'Confirmed end of employment'};
  await w.run(()=>repo.updateRelationship(end));
  const before=await f.snapshot(w.tenantId,edge.relationshipId),foreignBefore=await f.snapshot(other.tenantId,foreign.relationshipId);
  await assert.rejects(w.run(()=>repo.updateRelationship({...end,status:'active',effectiveTo:null})),{code:PERSISTENCE_CODES.CONFLICT});
  await assert.rejects(other.run(()=>repo.updateRelationship({...end,...other.input,expectedVersion:2,status:'active',effectiveTo:null})),{code:PERSISTENCE_CODES.NOT_FOUND});
  await assert.rejects(w.run(()=>repo.updateRelationship({...end,relationshipId:foreign.relationshipId})),{code:PERSISTENCE_CODES.NOT_FOUND});
  assert.deepEqual(await f.snapshot(w.tenantId,edge.relationshipId),before);
  assert.deepEqual(await f.snapshot(other.tenantId,foreign.relationshipId),foreignBefore);
  const invisible=await f.tenantPool.withTenantSession(other.tenantId,s=>s.query('SELECT relationship_id FROM relationships WHERE tenant_id=$1 AND relationship_id=$2',[w.tenantId,edge.relationshipId]));
  assert.equal(invisible.rowCount,0,'runtime RLS also hides the foreign relationship from direct SQL');
 });

 await t.test('a replacement active edge prevents reactivation without changing either history',async()=>{
  const w=await f.world(),first=await w.run(()=>repo.createRelationship(w.edge));
  await w.run(()=>repo.updateRelationship({...w.input,relationshipId:first.relationshipId,expectedVersion:1,status:'ended',effectiveTo:'2026-11-30',reason:'Previous employment interval ended'}));
  const replacement=await w.run(()=>repo.createRelationship({...w.edge,effectiveFrom:'2026-12-01'}));
  const firstBefore=await f.snapshot(w.tenantId,first.relationshipId),replacementBefore=await f.snapshot(w.tenantId,replacement.relationshipId);
  await assert.rejects(w.run(()=>repo.updateRelationship({...w.input,relationshipId:first.relationshipId,expectedVersion:2,status:'active',effectiveTo:null,reason:'Attempt to reactivate original employment'})),error=>{
   assert.equal(error.code,PERSISTENCE_CODES.CONFLICT);assert.equal(error.detail?.pgCode,'23505');return true;
  });
  assert.deepEqual(await f.snapshot(w.tenantId,first.relationshipId),firstBefore);
  assert.deepEqual(await f.snapshot(w.tenantId,replacement.relationshipId),replacementBefore);
  const active=(await repo.listRelationships(w.tenantId,{partyId:w.edge.fromPartyId})).filter(r=>r.status==='active');
  assert.deepEqual(active.map(r=>r.relationshipId),[replacement.relationshipId]);
 });

 await t.test('a real sensitive-audit insert failure rolls back the relationship update and domain event',async()=>{
  const w=await f.world(),edge=await w.run(()=>repo.createRelationship(w.edge)),before=await f.snapshot(w.tenantId,edge.relationshipId);
  // Test-only trigger in this disposable database. This fires after the domain event has attempted its audit mirror.
  await f.owner.withAdminSession(async s=>{
   await s.query(`CREATE FUNCTION wimblo_test_reject_relationship_audit() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN IF NEW.action='access.relationship.updated' THEN RAISE EXCEPTION 'relationship audit fault injection' USING ERRCODE='P0001'; END IF; RETURN NEW; END $fn$`);
   await s.query('CREATE TRIGGER wimblo_test_relationship_audit_failure BEFORE INSERT ON wimblo_platform.sensitive_audit FOR EACH ROW EXECUTE FUNCTION wimblo_test_reject_relationship_audit()');
  });
  const end={...w.input,relationshipId:edge.relationshipId,expectedVersion:1,status:'ended',effectiveTo:'2026-12-01',reason:'Confirmed end requiring durable audit'};
  try{
   await assert.rejects(w.run(()=>repo.updateRelationship(end)),error=>{assert.match(error.message,/relationship audit fault injection/);assert.equal(error.detail?.pgCode,'P0001');return true;});
   assert.deepEqual(await f.snapshot(w.tenantId,edge.relationshipId),before,'status, version, timestamps, domain history and sensitive history must all roll back');
  }finally{
   await f.owner.withAdminSession(async s=>{await s.query('DROP TRIGGER wimblo_test_relationship_audit_failure ON wimblo_platform.sensitive_audit');await s.query('DROP FUNCTION wimblo_test_reject_relationship_audit()');});
  }
  const retry=await w.run(()=>repo.updateRelationship(end));assert.equal(retry.version,2);
  const after=await f.snapshot(w.tenantId,edge.relationshipId);assert.equal(after.events.length,2);assert.equal(after.audit.length,2);
 });

 await t.test('invalid calendar/order and forged trusted actors cannot alter saved history',async()=>{
  const w=await f.world(),edge=await w.run(()=>repo.createRelationship(w.edge)),before=await f.snapshot(w.tenantId,edge.relationshipId);
  const end={...w.input,relationshipId:edge.relationshipId,expectedVersion:1,status:'ended',effectiveTo:'2026-12-01',reason:'Confirmed end of employment'};
  for(const effectiveTo of ['2026-02-30','2024-02-28'])await assert.rejects(w.run(()=>repo.updateRelationship({...end,effectiveTo})),{code:PERSISTENCE_CODES.INVALID});
  await assert.rejects(w.run(()=>repo.updateRelationship({...end,actorIdentityId:w.otherIdentityId})),{code:PERSISTENCE_CODES.ISOLATION});
  await assert.rejects(repo.updateRelationship(end),{code:PERSISTENCE_CODES.ISOLATION});
  assert.deepEqual(await f.snapshot(w.tenantId,edge.relationshipId),before);
 });
});
