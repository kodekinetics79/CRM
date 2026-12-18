import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {
  MIGRATIONS,
  SCHEMA_VERSION,
  TENANT_FOUNDATION_TABLES,
  PERSISTENCE_CODES,
  applicationRoleGrants,
  applyMigrations,
  controlPlaneRoleGrants,
  createPostgresPool,
  createPostgresRepository,
  createPostgresObjectCatalog,
  createPrivateObjectStore,
  createMemoryObjectBackend,
  resolveResidency,
  createTenantBackup,
  restoreTenantBackup,
  verifyRestore
} from '../../server/persistence/index.js';
import {createCrmRepository} from '../../server/production/crmRepository.js';
import {certifyProductionPools} from '../../server/production/startupChecks.js';

const BASE_URL=process.env.WIMBLO_FOUNDATION_VERIFY_PG_URL||'postgres://wimblo_admin:wimblo-foundation@127.0.0.1:57733/wimblo_foundation';

const identifier=value=>{
  if(!/^[a-z_][a-z0-9_]{0,62}$/.test(value))throw new Error(`Unsafe test identifier: ${value}`);
  return `"${value}"`;
};

const databaseUrl=(database,user,password)=>{
  const url=new URL(BASE_URL);
  url.pathname=`/${database}`;
  if(user)url.username=user;
  if(password)url.password=password;
  return url.toString();
};

async function disposableDatabase({bypassRls}){
  const parsed=new URL(BASE_URL);
  if(!['127.0.0.1','localhost','::1'].includes(parsed.hostname))throw new Error('Database boundary tests require a loopback PostgreSQL server.');
  const stamp=`${process.pid}_${Date.now().toString(36)}_${randomUUID().slice(0,8)}`.toLowerCase();
  const database=`wimblo_boundary_${stamp}`;
  const ownerRole=`wimblo_owner_${stamp}`;
  const tenantRole=`wimblo_tenant_${stamp}`;
  const controlRole=`wimblo_control_${stamp}`;
  const password='wimblo-local-boundary';
  const admin=createPostgresPool({connectionString:BASE_URL,acquireAttempts:1,connectionTimeoutMs:3_000,applicationName:'wimblo-boundary-admin'});
  const pools=[];
  await admin.withAdminSession(async session=>{
    await session.query(`CREATE ROLE ${identifier(ownerRole)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE ${bypassRls?'BYPASSRLS':'NOBYPASSRLS'} PASSWORD '${password}'`);
    await session.query(`CREATE ROLE ${identifier(tenantRole)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${password}'`);
    await session.query(`CREATE ROLE ${identifier(controlRole)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${password}'`);
    await session.query(`CREATE DATABASE ${identifier(database)} OWNER ${identifier(ownerRole)}`);
  });
  const owner=createPostgresPool({connectionString:databaseUrl(database,ownerRole,password),max:2,applicationName:'wimblo-boundary-owner'});
  pools.push(owner);
  return {
    database,ownerRole,tenantRole,controlRole,password,owner,
    makeTenantPool(){const pool=createPostgresPool({connectionString:databaseUrl(database,tenantRole,password),max:2,applicationName:'wimblo-boundary-tenant'});pools.push(pool);return pool;},
    makeControlPool(){const pool=createPostgresPool({connectionString:databaseUrl(database,controlRole,password),max:2,applicationName:'wimblo-boundary-control'});pools.push(pool);return pool;},
    async cleanup(){
      for(const pool of pools.reverse())await pool.end().catch(()=>{});
      await admin.withAdminSession(async session=>{
        await session.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);
        await session.query(`DROP DATABASE IF EXISTS ${identifier(database)}`);
        await session.query(`DROP ROLE IF EXISTS ${identifier(tenantRole)}`);
        await session.query(`DROP ROLE IF EXISTS ${identifier(controlRole)}`);
        await session.query(`DROP ROLE IF EXISTS ${identifier(ownerRole)}`);
      });
      await admin.end();
    }
  };
}

test('migration execution refuses a non-bypassing owner before forced-RLS schema is installed',async()=>{
  const fixture=await disposableDatabase({bypassRls:false});
  try{
    await assert.rejects(()=>fixture.owner.withAdminSession(session=>applyMigrations(session)),error=>{
      assert.equal(error.code,PERSISTENCE_CODES.MIGRATION);
      assert.match(error.message,/migration owner/i);
      assert.match(error.message,/BYPASSRLS|superuser/);
      return true;
    });
    const version=await fixture.owner.withAdminSession(session=>session.query('SELECT COALESCE(MAX(version),0)::int AS version FROM wimblo_schema_migrations'));
    assert.ok(version.rows[0].version<5,'forced-RLS migration was applied before the owner preflight refused the role');
  }finally{
    await fixture.cleanup();
  }
});

test('bypassing migration owner upgrades populated schemas while runtime roles remain isolated',async()=>{
  const fixture=await disposableDatabase({bypassRls:true});
  try{
    const closedTenant=randomUUID(),activeTenant=randomUUID(),jobId=randomUUID();
    const actor=randomUUID(),assignee=randomUUID(),inactive=randomUUID(),crossTenantIdentity=randomUUID();
    const partyId=randomUUID(),taskId=randomUUID(),noteId=randomUUID(),objectId=`boundary-${randomUUID()}`;

    await fixture.owner.withAdminSession(session=>applyMigrations(session,{list:MIGRATIONS.slice(0,8)}));
    await fixture.owner.withAdminSession(async session=>{
      await session.query("INSERT INTO tenants(tenant_id,name,residency_profile,database_region,storage_region,status) VALUES($1,'Closing tenant','north-america','us-east-1','us-east-1','exited'),($2,'Active tenant','north-america','us-east-1','us-east-1','active')",[closedTenant,activeTenant]);
      await session.query("INSERT INTO wimblo_platform.durable_jobs(tenant_id,job_id,queue,kind,idempotency_key,payload,state) VALUES($1,$2,'default','boundary.job','boundary-job','{}','dead_lettered')",[closedTenant,jobId]);
      await session.query("INSERT INTO wimblo_platform.dead_letter_jobs(tenant_id,job_id,reason_code,reason_detail) VALUES($1,$2,'BOUNDARY','Boundary test')",[closedTenant,jobId]);
    });

    await fixture.owner.withAdminSession(session=>applyMigrations(session,{list:MIGRATIONS.slice(0,14)}));
    await fixture.owner.withAdminSession(async session=>{
      await session.query("INSERT INTO wimblo_platform.global_identities(identity_id,normalized_email,display_name,password_hash) VALUES($1,'actor@example.invalid','Actor','x'),($2,'assignee@example.invalid','Assignee','x'),($3,'inactive@example.invalid','Inactive','x'),($4,'cross@example.invalid','Cross tenant','x')",[actor,assignee,inactive,crossTenantIdentity]);
      await session.query("INSERT INTO wimblo_platform.memberships(membership_id,tenant_id,identity_id,role,status) VALUES($1,$2,$3,'owner','active'),($4,$2,$5,'staff','active'),($6,$2,$7,'staff','suspended'),($8,$9,$10,'owner','active')",[randomUUID(),activeTenant,actor,randomUUID(),assignee,randomUUID(),inactive,randomUUID(),closedTenant,crossTenantIdentity]);
      await session.query("INSERT INTO parties(tenant_id,party_id,party_type,display_name) VALUES($1,$2,'person','Existing customer')",[activeTenant,partyId]);
      await session.query("INSERT INTO people(tenant_id,party_id,first_name,last_name) VALUES($1,$2,'Existing','Customer')",[activeTenant,partyId]);
    });

    await fixture.owner.withAdminSession(session=>applyMigrations(session));
    assert.equal(SCHEMA_VERSION,23);
    const lifecycle=await fixture.owner.withAdminSession(session=>session.query('SELECT status,lifecycle_version FROM tenants WHERE tenant_id=$1',[closedTenant]));
    assert.deepEqual(lifecycle.rows[0],{status:'closed',lifecycle_version:2});
    const backfill=await fixture.owner.withAdminSession(session=>session.query('SELECT subject_type,party_id::text FROM crm_subjects WHERE tenant_id=$1 AND subject_id=$2',[activeTenant,partyId]));
    assert.deepEqual(backfill.rows[0],{subject_type:'party',party_id:partyId});

    for(const sql of applicationRoleGrants(fixture.tenantRole))await fixture.owner.withAdminSession(session=>session.query(sql));
    for(const sql of controlPlaneRoleGrants(fixture.controlRole))await fixture.owner.withAdminSession(session=>session.query(sql));
    const tenantPool=fixture.makeTenantPool(),controlPool=fixture.makeControlPool();
    const certified=await certifyProductionPools({tenantPool,controlPool});
    assert.equal(certified.schemaVersion,23);

    const state=await controlPool.withAdminSession(session=>session.query('SELECT status,lifecycle_version FROM wimblo_platform.tenant_state($1)',[closedTenant]));
    assert.deepEqual(state.rows[0],{status:'closed',lifecycle_version:2});
    const runnable=await controlPool.withAdminSession(session=>session.query('SELECT tenant_id::text FROM wimblo_platform.runnable_tenant_ids()'));
    assert.deepEqual(runnable.rows,[{tenant_id:activeTenant}]);
    const deadLetters=await controlPool.withAdminSession(session=>session.query('SELECT wimblo_platform.dead_letter_count()::int AS count'));
    assert.equal(deadLetters.rows[0].count,1);

    const membership=async(tenant,identity)=>tenantPool.withTenantSession(activeTenant,session=>session.query('SELECT wimblo_platform.active_membership($1,$2) AS active',[tenant,identity]));
    assert.equal((await membership(activeTenant,actor)).rows[0].active,true);
    assert.equal((await membership(activeTenant,inactive)).rows[0].active,false);
    assert.equal((await membership(closedTenant,crossTenantIdentity)).rows[0].active,false);
    await assert.rejects(()=>tenantPool.withTenantSession(activeTenant,session=>session.query('SELECT identity_id FROM wimblo_platform.memberships')),/permission denied/);

    await tenantPool.withTransaction(activeTenant,session=>session.query("INSERT INTO object_metadata(tenant_id,object_id,revision,object_key,provider,bucket,namespace,region,residency_profile,custody,content_type,size_bytes,sha256,ciphertext_sha256,encryption_algorithm,encryption_key_id,state) VALUES($1,$2,1,$3,'memory','private','crm','us-east-1','north-america','provider-managed-key','application/pdf',10,$4,$4,'AES-256-GCM','boundary','active')",[activeTenant,objectId,`tenants/${activeTenant}/crm/${objectId}`,'a'.repeat(64)]));
    const repository=createCrmRepository({tenantPool});
    const activity=await repository.createActivity({tenantId:activeTenant,subjectId:partyId,actorIdentityId:actor,activityType:'call',summary:'Boundary call'});
    assert.equal(activity.actorIdentityId,actor);
    const task=await repository.createTask({tenantId:activeTenant,taskId,subjectId:partyId,title:'Boundary task',ownerIdentityId:assignee,actorIdentityId:actor});
    assert.equal(task.ownerIdentityId,assignee);
    const note=await repository.createNote({tenantId:activeTenant,noteId,subjectId:partyId,title:'Boundary note',body:'Verified',actorIdentityId:actor});
    assert.equal(note.noteId,noteId);
    const attachment=await repository.linkAttachment({tenantId:activeTenant,subjectId:partyId,objectId,objectRevision:1,fileName:'boundary.pdf',actorIdentityId:actor});
    assert.equal(attachment.actorIdentityId,actor);
    const owned=await repository.changeSubjectOwner({tenantId:activeTenant,subjectId:partyId,newOwnerIdentityId:assignee,expectedVersion:1,actorIdentityId:actor});
    assert.equal(owned.ownerIdentityId,assignee);

    for(const operation of [
      ()=>repository.createActivity({tenantId:activeTenant,subjectId:partyId,actorIdentityId:inactive,activityType:'call',summary:'Inactive actor'}),
      ()=>repository.createTask({tenantId:activeTenant,subjectId:partyId,title:'Cross tenant owner',ownerIdentityId:crossTenantIdentity,actorIdentityId:actor}),
      ()=>repository.changeSubjectOwner({tenantId:activeTenant,subjectId:partyId,newOwnerIdentityId:inactive,expectedVersion:2,actorIdentityId:actor})
    ])await assert.rejects(operation,error=>error.code===PERSISTENCE_CODES.ISOLATION);

    await fixture.owner.withAdminSession(session=>session.query(`GRANT SELECT(identity_id) ON wimblo_platform.memberships TO ${identifier(fixture.tenantRole)}`));
    await assert.rejects(()=>certifyProductionPools({tenantPool,controlPool}),error=>{
      assert.equal(error.code,PERSISTENCE_CODES.ISOLATION);
      assert.match(error.message,/memberships/);
      return true;
    });
    await fixture.owner.withAdminSession(session=>session.query(`REVOKE SELECT(identity_id) ON wimblo_platform.memberships FROM ${identifier(fixture.tenantRole)}`));
    await fixture.owner.withAdminSession(session=>session.query(`GRANT MAINTAIN ON wimblo_platform.memberships TO ${identifier(fixture.tenantRole)}`));
    await assert.rejects(()=>certifyProductionPools({tenantPool,controlPool}),error=>{
      assert.equal(error.code,PERSISTENCE_CODES.ISOLATION);
      assert.match(error.message,/memberships/);
      return true;
    });
    await fixture.owner.withAdminSession(session=>session.query(`REVOKE MAINTAIN ON wimblo_platform.memberships FROM ${identifier(fixture.tenantRole)}`));
    await fixture.owner.withAdminSession(session=>session.query(`GRANT TRIGGER ON wimblo_platform.memberships TO ${identifier(fixture.tenantRole)}`));
    await assert.rejects(()=>certifyProductionPools({tenantPool,controlPool}),error=>{
      assert.equal(error.code,PERSISTENCE_CODES.ISOLATION);
      assert.match(error.message,/memberships/);
      return true;
    });
    await fixture.owner.withAdminSession(session=>session.query(`REVOKE TRIGGER ON wimblo_platform.memberships FROM ${identifier(fixture.tenantRole)}`));
    await fixture.owner.withAdminSession(session=>session.query(`GRANT EXECUTE ON FUNCTION wimblo_platform.tenant_state(uuid) TO ${identifier(fixture.tenantRole)}`));
    await assert.rejects(()=>certifyProductionPools({tenantPool,controlPool}),error=>{
      assert.equal(error.code,PERSISTENCE_CODES.ISOLATION);
      assert.match(error.message,/tenant_state/);
      return true;
    });
  }finally{
    await fixture.cleanup();
  }
});

const CRM_RECOVERY_TABLES=Object.freeze([
 'parties','people','organizations','contact_points','relationships','party_events',
 'pipelines','pipeline_stages','leads','opportunities','opportunity_stage_events',
 'crm_subjects','crm_activities','crm_tasks','crm_task_events','crm_notes','crm_note_revisions','crm_attachment_links','crm_ownership_events',
 'crm_saved_reports','crm_import_batches','crm_import_source_mappings',
 'fundraising_settings','fundraising_receipt_profiles','fundraising_receipt_counters','fundraising_campaigns','fundraising_designations',
 'fundraising_pledges','fundraising_gifts','fundraising_gift_allocations','fundraising_receipts','fundraising_events'
]);
const EXCLUDED_RECOVERY_TABLES=Object.freeze([
 'tenants','records','users','settings','audit_entries','gift_ledger','gift_allocations',
 'wimblo_platform.global_identities','wimblo_platform.memberships','wimblo_platform.module_catalog','wimblo_platform.control_audit'
]);

test('tenant logical backup restores and verifies every production CRM, fundraising and foundation table',async()=>{
 const source=await disposableDatabase({bypassRls:true}),target=await disposableDatabase({bypassRls:true});
 try{
  await source.owner.withAdminSession(session=>applyMigrations(session));
  await target.owner.withAdminSession(session=>applyMigrations(session));
  for(const sql of applicationRoleGrants(source.tenantRole))await source.owner.withAdminSession(session=>session.query(sql));
  for(const sql of applicationRoleGrants(target.tenantRole))await target.owner.withAdminSession(session=>session.query(sql));
  const sourcePool=source.makeTenantPool(),targetPool=target.makeTenantPool(),tenantId=randomUUID(),partyId=randomUUID(),identityId=randomUUID();
  const pipelineId=randomUUID(),stageId=randomUUID(),leadId=randomUUID(),opportunityId=randomUUID(),moduleEventId=randomUUID(),taskId=randomUUID(),reportId=randomUUID();
  const jsonVariants=[
   {kind:'array',value:['retained',{nested:[1,true,null]}]},
   {kind:'string',value:'retained string'},
   {kind:'number',value:42.5},
   {kind:'boolean',value:false},
   {kind:'null',value:null}
  ].map((item,index)=>({...item,moduleKey:['marketing','service','events','membership','grants'][index],moduleEventId:randomUUID(),partyEventId:randomUUID(),opportunityEventId:randomUUID(),taskEventId:randomUUID(),taskAction:['created','updated','completed','reopened','cancelled'][index]}));
  const jobPayloadCases=[
   {kind:'object',payload:{subject:{id:partyId,kind:'party'},attempts:[{number:1,outcome:'retained'}],flags:{nested:true}}},
   {kind:'array',payload:['retained',{nested:[1,true,null]}]},
   {kind:'string',payload:'retained string'},
   {kind:'number',payload:42.5},
   {kind:'boolean',payload:true},
   {kind:'null',payload:null}
  ].map(item=>({...item,jobId:randomUUID()}));
  const jobId=jobPayloadCases[0].jobId;
  const parentDesignationId='f0000000-0000-4000-8000-000000000001',childDesignationId='10000000-0000-4000-8000-000000000002';
  const campaignId=randomUUID(),pledgeId=randomUUID(),giftId=randomUUID(),receiptId='f0000000-0000-4000-8000-000000000003',replacementId='10000000-0000-4000-8000-000000000004';
  const receiptSnapshot={amount:{cents:12500,currency:'USD'},allocations:[{designationId:childDesignationId,cents:12500}]};
  // Tenant registration is an operator action; runtime repositories may only open existing tenants.
  for(const fixture of [source,target])await fixture.owner.withAdminSession(session=>session.query(
   "INSERT INTO tenants(tenant_id,name,residency_profile,database_region,storage_region) VALUES($1,'CRM recovery fixture','north-america','us-east-1','us-east-1')",[tenantId]));
  await assert.rejects(()=>createPostgresRepository({pool:sourcePool,tenantId:randomUUID()}),/tenant has not been provisioned/i);
  const sourceRepository=await createPostgresRepository({pool:sourcePool,tenantId});
  const targetRepository=await createPostgresRepository({pool:targetPool,tenantId});
  await source.owner.withAdminSession(async session=>{
   await session.query("INSERT INTO wimblo_platform.global_identities(identity_id,normalized_email,display_name,password_hash) VALUES($1,$2,'Recovery owner','x')",[identityId,`recovery-${source.database}@example.invalid`]);
   await session.query("INSERT INTO wimblo_platform.memberships(membership_id,tenant_id,identity_id,role,status) VALUES($1,$2,$3,'owner','active')",[randomUUID(),tenantId,identityId]);
  });
  await sourcePool.withTransaction(tenantId,async session=>{
   await session.query("INSERT INTO parties(tenant_id,party_id,party_type,display_name) VALUES($1,$2,'person','Recovered customer')",[tenantId,partyId]);
   await session.query("INSERT INTO people(tenant_id,party_id,first_name,last_name) VALUES($1,$2,'Recovered','Customer')",[tenantId,partyId]);
   await session.query("INSERT INTO pipelines(tenant_id,pipeline_id,name,is_default) VALUES($1,$2,'Recovery pipeline',true)",[tenantId,pipelineId]);
   await session.query("INSERT INTO pipeline_stages(tenant_id,stage_id,pipeline_id,name,kind,position,probability) VALUES($1,$2,$3,'Won','won',1,100)",[tenantId,stageId,pipelineId]);
   await session.query("INSERT INTO leads(tenant_id,lead_id,party_id,pipeline_id,stage_id,source,status,owner_identity_id,expected_value_cents,currency,probability,expected_close_date) VALUES($1,$2,$3,$4,$5,'recovery','qualified',$6,12500,'USD',100,'2026-12-01')",[tenantId,leadId,partyId,pipelineId,stageId,identityId]);
   await session.query("INSERT INTO opportunities(tenant_id,opportunity_id,party_id,pipeline_id,stage_id,lead_id,name,amount_cents,currency,probability,expected_close_date,status,owner_identity_id) VALUES($1,$2,$3,$4,$5,$6,'Recovered opportunity',12500,'USD',100,'2026-12-01','won',$7)",[tenantId,opportunityId,partyId,pipelineId,stageId,leadId,identityId]);
   await session.query("UPDATE leads SET status='converted',converted_opportunity_id=$3 WHERE tenant_id=$1 AND lead_id=$2",[tenantId,leadId,opportunityId]);
   await session.query("INSERT INTO crm_subjects(tenant_id,subject_id,subject_type,party_id,owner_identity_id) VALUES($1,$2,'party',$2,$3)",[tenantId,partyId,identityId]);
   await session.query("INSERT INTO crm_tasks(tenant_id,task_id,subject_id,title,owner_identity_id) VALUES($1,$2,$3,'JSON restore task',$4)",[tenantId,taskId,partyId,identityId]);
   await session.query("INSERT INTO crm_saved_reports(tenant_id,report_id,name,dataset,definition,owner_identity_id) VALUES($1,$2,'JSON restore report','parties',$3::jsonb,$4)",[tenantId,reportId,JSON.stringify({columns:['displayName'],filters:{active:true}}),identityId]);
   await session.query("INSERT INTO fundraising_settings(tenant_id,base_currency) VALUES($1,'USD')",[tenantId]);
   await session.query("INSERT INTO fundraising_receipt_profiles(tenant_id,profile_version,organization_name,address,tax_identifier,signature_label,approved_by_identity_id) VALUES($1,1,'Fixture charity','Fixture address','fixture-tax','Secretary',$2)",[tenantId,identityId]);
   await session.query("INSERT INTO fundraising_receipt_counters(tenant_id,next_number) VALUES($1,3)",[tenantId]);
   await session.query("INSERT INTO fundraising_campaigns(tenant_id,campaign_id,name,campaign_type,currency) VALUES($1,$2,'Fixture campaign','annual','USD')",[tenantId,campaignId]);
   await session.query("INSERT INTO fundraising_designations(tenant_id,designation_id,name) VALUES($1,$2,'Parent')",[tenantId,parentDesignationId]);
   await session.query("INSERT INTO fundraising_designations(tenant_id,designation_id,name,parent_designation_id) VALUES($1,$2,'Child',$3)",[tenantId,childDesignationId,parentDesignationId]);
   await session.query("INSERT INTO fundraising_pledges(tenant_id,pledge_id,party_id,name,amount_cents,currency,start_date,installments,frequency,designation_id,campaign_id,created_by_identity_id) VALUES($1,$2,$3,'Recovered pledge',25000,'USD','2026-10-01',2,'monthly',$4,$5,$6)",[tenantId,pledgeId,partyId,childDesignationId,campaignId,identityId]);
   await session.query("INSERT INTO fundraising_gifts(tenant_id,gift_id,party_id,gift_date,amount_cents,currency,gift_type,payment_method,pledge_id,campaign_id,recorded_by_identity_id) VALUES($1,$2,$3,'2026-10-01',12500,'USD','cash','check',$4,$5,$6)",[tenantId,giftId,partyId,pledgeId,campaignId,identityId]);
   await session.query("INSERT INTO fundraising_gift_allocations(tenant_id,gift_id,designation_id,amount_cents,currency) VALUES($1,$2,$3,12500,'USD')",[tenantId,giftId,childDesignationId]);
   await session.query("INSERT INTO fundraising_receipts(tenant_id,receipt_id,gift_id,party_id,status,receipt_number,profile_version,snapshot,snapshot_sha256,monetary_cents,currency,issue_date,issue_channel,printed,hand_signed,void_reason,prepared_by_identity_id,issued_by_identity_id,voided_by_identity_id) VALUES($1,$2,$3,$4,'voided','R-1',1,$5::jsonb,$6,12500,'USD','2026-10-03','print',true,true,'Corrected',$7,$7,$7)",[tenantId,receiptId,giftId,partyId,JSON.stringify(receiptSnapshot),'a'.repeat(64),identityId]);
   await session.query("INSERT INTO fundraising_receipts(tenant_id,receipt_id,gift_id,party_id,status,receipt_number,profile_version,snapshot,snapshot_sha256,monetary_cents,currency,issue_date,issue_channel,printed,hand_signed,prior_receipt_id,reissue_reason,prepared_by_identity_id,issued_by_identity_id) VALUES($1,$2,$3,$4,'issued','R-2',1,$5::jsonb,$6,12500,'USD','2026-10-03','print',true,true,$7,'Corrected',$8,$8)",[tenantId,replacementId,giftId,partyId,JSON.stringify(receiptSnapshot),'a'.repeat(64),receiptId,identityId]);
   await session.query("INSERT INTO fundraising_events(tenant_id,event_id,target_type,target_id,action,actor_identity_id,details) VALUES($1,$2,'receipt',$3,'issued',$4,$5::jsonb)",[tenantId,randomUUID(),replacementId,identityId,JSON.stringify({receipt:receiptSnapshot})]);
   await session.query("INSERT INTO wimblo_platform.tenant_modules(tenant_id,module_key,state,enabled_at) VALUES($1,'core','enabled',now())",[tenantId]);
   await session.query("INSERT INTO wimblo_platform.module_events(tenant_id,event_id,module_key,event_type,actor_identity_id,details) VALUES($1,$2,'core','enabled',$3,'{\"reason\":\"recovery\"}')",[tenantId,moduleEventId,identityId]);
   for(const item of jsonVariants){
    const value=JSON.stringify(item.value);
    await session.query("INSERT INTO wimblo_platform.tenant_modules(tenant_id,module_key,state,config) VALUES($1,$2,'disabled',$3::jsonb)",[tenantId,item.moduleKey,value]);
    await session.query("INSERT INTO wimblo_platform.module_events(tenant_id,event_id,module_key,event_type,actor_identity_id,details) VALUES($1,$2,$3,$4,$5,$6::jsonb)",[tenantId,item.moduleEventId,item.moduleKey,`json-${item.kind}`,identityId,value]);
    await session.query("INSERT INTO party_events(tenant_id,event_id,target_type,target_id,action,actor_identity_id,details) VALUES($1,$2,'party',$3,$4,$5,$6::jsonb)",[tenantId,item.partyEventId,partyId,`json-${item.kind}`,identityId,value]);
    await session.query("INSERT INTO opportunity_stage_events(tenant_id,event_id,opportunity_id,pipeline_id,to_stage_id,action,actor_identity_id,details) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)",[tenantId,item.opportunityEventId,opportunityId,pipelineId,stageId,`json-${item.kind}`,identityId,value]);
    await session.query("INSERT INTO crm_task_events(tenant_id,event_id,task_id,subject_id,action,actor_identity_id,details,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,now())",[tenantId,item.taskEventId,taskId,partyId,item.taskAction,identityId,value]);
   }
   for(const [index,item] of jobPayloadCases.entries())await session.query(
    "INSERT INTO wimblo_platform.durable_jobs(tenant_id,job_id,queue,kind,idempotency_key,payload,state,attempts) VALUES($1,$2,'default','recovery.job',$3,$4::jsonb,$5,$6)",
    [tenantId,item.jobId,`recovery-foundation-${item.kind}`,JSON.stringify(item.payload),index===0?'dead_lettered':'ready',index===0?1:0]);
   await session.query("INSERT INTO wimblo_platform.durable_job_attempts(tenant_id,job_id,attempt,worker_id,started_at,finished_at,outcome,error_code,error_detail) VALUES($1,$2,1,'recovery-worker',now(),now(),'dead_lettered','RECOVERY_TEST','retained')",[tenantId,jobId]);
   await session.query("INSERT INTO wimblo_platform.dead_letter_jobs(tenant_id,job_id,reason_code,reason_detail) VALUES($1,$2,'RECOVERY_TEST','retained')",[tenantId,jobId]);
  });
  const backup=await createTenantBackup({repository:sourceRepository,encryptionKey:'d'.repeat(64),now:()=> '2026-11-11T12:00:00.000Z'});
  assert.ok(backup.manifest.digest.tenantData,'CRM tenant-table digest is missing from the backup manifest');
  for(const table of CRM_RECOVERY_TABLES)assert.ok(Object.hasOwn(backup.manifest.digest.tenantData,table),`${table} is absent from the backup manifest`);
  for(const table of TENANT_FOUNDATION_TABLES)assert.ok(Object.hasOwn(backup.manifest.digest.tenantData,table),`${table} is absent from the backup manifest`);
  for(const table of EXCLUDED_RECOVERY_TABLES)assert.equal(Object.hasOwn(backup.manifest.digest.tenantData,table),false,`${table} crossed its explicit backup boundary`);
  assert.equal(backup.manifest.digest.tenantData.parties.count,1);
  for(const table of CRM_RECOVERY_TABLES.filter(table=>table.startsWith('fundraising_')))assert.equal(backup.manifest.digest.tenantData[table].count,['fundraising_designations','fundraising_receipts'].includes(table)?2:1,table);
  const sourceDump=await sourceRepository.exportTenant();
  assert.equal(sourceDump.tenantData.fundraising_designations[0].designation_id,childDesignationId,'fixture must canonically order child before parent');
  assert.equal(sourceDump.tenantData.fundraising_receipts[0].receipt_id,replacementId,'fixture must canonically order replacement before prior');
  for(const table of TENANT_FOUNDATION_TABLES){
   const expected=table==='wimblo_platform.durable_jobs'?jobPayloadCases.length:['wimblo_platform.tenant_modules','wimblo_platform.module_events'].includes(table)?jsonVariants.length+1:1;
   assert.equal(backup.manifest.digest.tenantData[table].count,expected,`${table} source rows were not captured`);
  }
  let targetFactoryCalls=0;
  await assert.rejects(()=>restoreTenantBackup({
   archive:backup.archive,encryptionKey:'d'.repeat(64),expectedTenantId:tenantId,
   createTargetRepository:()=>{targetFactoryCalls++;return targetRepository;}
  }),/control-plane prerequisite validation.*required/i);
  assert.equal(targetFactoryCalls,0,'restore target was opened before required control-plane validation');
  const validateTargetControlPlane=async requirements=>target.owner.withAdminSession(async session=>{
   const identities=await session.query('SELECT identity_id::text FROM wimblo_platform.global_identities WHERE identity_id=ANY($1::uuid[])',[requirements.identityIds]);
   const memberships=await session.query('SELECT identity_id::text FROM wimblo_platform.memberships WHERE tenant_id=$1 AND identity_id=ANY($2::uuid[])',[requirements.tenantId,requirements.membershipIdentityIds]);
   return {identityIds:identities.rows.map(row=>row.identity_id),membershipIdentityIds:memberships.rows.map(row=>row.identity_id)};
  });
  await target.owner.withAdminSession(session=>session.query("INSERT INTO wimblo_platform.global_identities(identity_id,normalized_email,display_name,password_hash) VALUES($1,$2,'Recovery owner','x')",[identityId,`recovery-${target.database}@example.invalid`]));
  await assert.rejects(()=>restoreTenantBackup({
   archive:backup.archive,encryptionKey:'d'.repeat(64),expectedTenantId:tenantId,
   validateControlPlanePrerequisites:validateTargetControlPlane,
   createTargetRepository:()=>{targetFactoryCalls++;return targetRepository;}
  }),/membership/i);
  assert.equal(targetFactoryCalls,0,'restore target was opened with incomplete control-plane prerequisites');
  const untouched=await targetPool.withTenantSession(tenantId,session=>session.query('SELECT count(*)::int AS count FROM parties'));
  assert.equal(untouched.rows[0].count,0,'failed prerequisite validation partially restored tenant rows');
  await target.owner.withAdminSession(session=>session.query("INSERT INTO wimblo_platform.memberships(membership_id,tenant_id,identity_id,role,status) VALUES($1,$2,$3,'owner','active')",[randomUUID(),tenantId,identityId]));
  const restored=await restoreTenantBackup({
   archive:backup.archive,encryptionKey:'d'.repeat(64),expectedTenantId:tenantId,closeTarget:false,
   validateControlPlanePrerequisites:validateTargetControlPlane,
   createTargetRepository:()=>{targetFactoryCalls++;return targetRepository;}
  });
  assert.equal(targetFactoryCalls,1);
  try{
   assert.equal(restored.verification.verified,true);
   const evidence=await verifyRestore({manifest:backup.manifest,source:sourceRepository,restored:restored.repository});
   assert.equal(evidence.verified,true);
   assert.equal(evidence.tenantData.parties.count,1);
   const rows=await targetPool.withTenantSession(tenantId,session=>session.query(`SELECT
    (SELECT count(*) FROM parties)::int AS parties,
    (SELECT count(*) FROM people)::int AS people,
    (SELECT count(*) FROM crm_subjects)::int AS subjects,
    (SELECT count(*) FROM leads WHERE status='converted')::int AS converted_leads,
    (SELECT count(*) FROM opportunities WHERE lead_id=$1)::int AS linked_opportunities,
    (SELECT count(*) FROM wimblo_platform.tenant_modules)::int AS tenant_modules,
    (SELECT count(*) FROM wimblo_platform.module_events)::int AS module_events,
    (SELECT count(*) FROM wimblo_platform.durable_jobs)::int AS durable_jobs,
    (SELECT count(*) FROM wimblo_platform.durable_job_attempts)::int AS durable_job_attempts,
    (SELECT count(*) FROM wimblo_platform.dead_letter_jobs)::int AS dead_letter_jobs`,[leadId]));
   assert.deepEqual(rows.rows[0],{parties:1,people:1,subjects:1,converted_leads:1,linked_opportunities:1,tenant_modules:jsonVariants.length+1,module_events:jsonVariants.length+1,durable_jobs:jobPayloadCases.length,durable_job_attempts:1,dead_letter_jobs:1});
   const restoredJobs=await targetPool.withTenantSession(tenantId,session=>session.query('SELECT job_id::text,payload FROM wimblo_platform.durable_jobs ORDER BY idempotency_key'));
   const payloadById=new Map(restoredJobs.rows.map(row=>[row.job_id,row.payload]));
   for(const item of jobPayloadCases)assert.deepEqual(payloadById.get(item.jobId),item.payload,`${item.kind} JSON payload changed during restore`);
   const jsonRows=await targetPool.withTenantSession(tenantId,session=>session.query(`SELECT 'module_config' AS source,module_key AS key,config AS value FROM wimblo_platform.tenant_modules WHERE module_key=ANY($1)
    UNION ALL SELECT 'module_event',event_id::text,details FROM wimblo_platform.module_events WHERE event_id=ANY($2::uuid[])
    UNION ALL SELECT 'party_event',event_id::text,details FROM party_events WHERE event_id=ANY($3::uuid[])
    UNION ALL SELECT 'opportunity_event',event_id::text,details FROM opportunity_stage_events WHERE event_id=ANY($4::uuid[])
    UNION ALL SELECT 'task_event',event_id::text,details FROM crm_task_events WHERE event_id=ANY($5::uuid[])`,[
     jsonVariants.map(item=>item.moduleKey),jsonVariants.map(item=>item.moduleEventId),jsonVariants.map(item=>item.partyEventId),jsonVariants.map(item=>item.opportunityEventId),jsonVariants.map(item=>item.taskEventId)]));
   const restoredJson=new Map(jsonRows.rows.map(row=>[`${row.source}:${row.key}`,row.value]));
   for(const item of jsonVariants)for(const [source,key] of [['module_config',item.moduleKey],['module_event',item.moduleEventId],['party_event',item.partyEventId],['opportunity_event',item.opportunityEventId],['task_event',item.taskEventId]])
    assert.deepEqual(restoredJson.get(`${source}:${key}`),item.value,`${source} ${item.kind} JSON changed during restore`);
   const restoredReport=await targetPool.withTenantSession(tenantId,session=>session.query('SELECT definition FROM crm_saved_reports WHERE report_id=$1',[reportId]));
   assert.deepEqual(restoredReport.rows[0].definition,{columns:['displayName'],filters:{active:true}});
  }finally{await restored.repository.close();}
 }finally{
  await Promise.all([source.cleanup(),target.cleanup()]);
 }
});

// Real PostgreSQL lifecycle authority; the in-memory provider isolates deletion ordering
// from infrastructure. The CI verifier separately runs the same lifecycle on real S3.
test('database retention authority rejects future app clocks and preserves provider bytes if retention is extended after a deletion request',{timeout:20_000},async()=>{
 const fixture=await disposableDatabase({bypassRls:true});
 try{
  const tenantId=randomUUID();
  await fixture.owner.withAdminSession(async session=>{
   await applyMigrations(session);
   for(const sql of applicationRoleGrants(fixture.tenantRole))await session.query(sql);
   await session.query("INSERT INTO tenants(tenant_id,name,residency_profile,database_region,storage_region) VALUES($1,'Object lifecycle verification','north-america','us-east-1','us-east-1')",[tenantId]);
  });
  const tenantPool=fixture.makeTenantPool();
  const {rows:[dates]}=await tenantPool.withTenantSession(tenantId,session=>session.query("SELECT to_char(current_date-2,'YYYY-MM-DD') AS expired,to_char(current_date+2,'YYYY-MM-DD') AS retained,to_char(current_date+4,'YYYY-MM-DD') AS future"));
  const backend=createMemoryObjectBackend(),catalog=createPostgresObjectCatalog({pool:tenantPool,tenantId});
  const options={backend,catalog,residency:resolveResidency({databaseRegion:'us-east-1',storageRegion:'us-east-1'}),encryptionKey:'a'.repeat(64),namespace:'boundary'};
  const store=createPrivateObjectStore(options),future=createPrivateObjectStore({...options,clock:()=>new Date(`${dates.future}T00:00:00.000Z`)});
  const retained={tenantId,objectId:'retained-document',revision:1},expired={tenantId,objectId:'expired-document',revision:1};
  const bytes=Buffer.from('%PDF-1.7\nSynthetic document');
  await store.put({...retained,bytes,contentType:'application/pdf',retainUntil:dates.retained});
  await assert.rejects(()=>future.requestDeletion(retained),error=>error.code===PERSISTENCE_CODES.INVALID&&error.detail?.pgCode==='23514'&&/inside its retention window/.test(error.message));
  assert.equal((await store.describe(retained)).state,'active');
  assert.deepEqual((await store.get(retained)).bytes,bytes);

  await store.put({...expired,bytes,contentType:'application/pdf',retainUntil:dates.expired});
  await store.requestDeletion(expired);
  await store.setRetention(expired,dates.retained);
  await assert.rejects(()=>future.confirmDeletion(expired),/retention window|retained until/);
  assert.equal((await store.describe(expired)).state,'deletion_requested');
  assert.deepEqual((await store.get(expired)).bytes,bytes,'refused deletion must retain the provider bytes');

  // A hold transaction winning the row lock before confirmation must prevent removal,
  // even if the application describe observed the earlier unheld snapshot.
  const held={tenantId,objectId:'concurrent-hold',revision:1};
  await store.put({...held,bytes,contentType:'application/pdf',retainUntil:dates.expired});
  await store.requestDeletion(held);
  let holdReady,releaseHold,claimReady;
  const locked=new Promise(resolve=>{holdReady=resolve;}),holdGate=new Promise(resolve=>{releaseHold=resolve;}),claiming=new Promise(resolve=>{claimReady=resolve;});
  const holdTransaction=tenantPool.withTransaction(tenantId,async session=>{
   await session.query("SELECT state FROM wimblo_platform.object_lifecycle_update($1,$2,1,NULL,NULL,true,NULL,NULL)",[tenantId,held.objectId]);
   holdReady();await holdGate;
  });
  holdTransaction.catch(()=>{});
  let confirmation;
  try{
   await Promise.race([locked,holdTransaction.then(()=>{throw new Error('Hold transaction ended before claiming its lock');})]);
   const contender=createPrivateObjectStore({...options,catalog:{...catalog,update(ref,patch){if(patch.state==='deletion_confirming')claimReady();return catalog.update(ref,patch);}}});
   confirmation=contender.confirmDeletion(held);confirmation.catch(()=>{});
   await Promise.race([claiming,confirmation.then(()=>{throw new Error('Confirmation completed before the protection lock');})]);
  }finally{releaseHold();await holdTransaction;}
  await assert.rejects(confirmation,/legal hold/);
  assert.equal((await store.describe(held)).legalHold,true);
  assert.deepEqual((await store.get(held)).bytes,bytes,'the winning legal hold preserved provider bytes');
 }finally{await fixture.cleanup();}
});

test('provider deletion has a durable exclusive protection fence and exact retry after ambiguous removal and finalization failure',{timeout:20_000},async()=>{
 const fixture=await disposableDatabase({bypassRls:true});
 let releaseRemoval,pending,target;
 try{
  const tenantId=randomUUID();
  await fixture.owner.withAdminSession(async session=>{
   await applyMigrations(session);
   for(const sql of applicationRoleGrants(fixture.tenantRole))await session.query(sql);
   await session.query("INSERT INTO tenants(tenant_id,name,residency_profile,database_region,storage_region) VALUES($1,'Object deletion race','north-america','us-east-1','us-east-1')",[tenantId]);
  });
  const tenantPool=fixture.makeTenantPool();
  const {rows:[dates]}=await tenantPool.withTenantSession(tenantId,session=>session.query("SELECT to_char(current_date-2,'YYYY-MM-DD') AS expired,to_char(current_date+2,'YYYY-MM-DD') AS retained"));
  const memory=createMemoryObjectBackend(),catalog=createPostgresObjectCatalog({pool:tenantPool,tenantId});
  let enteredRemoval;const entered=new Promise(resolve=>{enteredRemoval=resolve;});
  const gate=new Promise(resolve=>{releaseRemoval=resolve;});
  const removals=[];
  const backend={...memory,async remove(key,version){
   removals.push([key,version]);
   if(removals.length===1){enteredRemoval();await gate;await memory.remove(key,version);throw new Error('simulated ambiguous provider completion');}
   return memory.remove(key,version);
  }};
  let failFinalization=true;
  const retryCatalog={...catalog,async update(ref,patch){
   if(patch.state==='deleted'&&failFinalization){failFinalization=false;throw new Error('simulated database finalization outage');}
   return catalog.update(ref,patch);
  }};
  const options={backend,catalog:retryCatalog,residency:resolveResidency({databaseRegion:'us-east-1',storageRegion:'us-east-1'}),encryptionKey:'a'.repeat(64),namespace:'boundary'};
  const store=createPrivateObjectStore(options),competitor=createPrivateObjectStore({...options,catalog});
  const ref={tenantId,objectId:'race-document',revision:1};
  const bytes=Buffer.from('%PDF-1.7\nSynthetic document');
  const object=await store.put({...ref,bytes,contentType:'application/pdf',retainUntil:dates.expired});
  await store.requestDeletion(ref);
  await assert.rejects(()=>catalog.update(ref,{state:'deleted',deletedAt:new Date().toISOString()}),/Illegal object state transition/);
  pending=store.confirmDeletion(ref);pending.catch(()=>{});
  await Promise.race([entered,pending.then(()=>{throw new Error('Confirmation completed without calling the provider');})]);
  assert.equal((await competitor.describe(ref)).state,'deletion_confirming');
  await assert.rejects(()=>competitor.setLegalHold(ref,true),/confirming|confirmation/);
  await assert.rejects(()=>competitor.setRetention(ref,dates.retained),/confirming|confirmation/);
  await assert.rejects(()=>tenantPool.withTenantSession(tenantId,session=>session.query("UPDATE object_metadata SET provider_version='changed' WHERE object_id=$1",[ref.objectId])),/confirming|confirmation/);
  await assert.rejects(()=>competitor.get(ref),/confirming|confirmation/);
  releaseRemoval();
  await assert.rejects(pending,error=>error.code===PERSISTENCE_CODES.UNAVAILABLE);
  assert.equal((await competitor.describe(ref)).state,'deletion_confirming');
  assert.equal(memory.size(),0,'provider removal may already have succeeded');
  // A logical recovery retains the pending custody state and exact reference, but is not an authorization
  // to activate a provider or automatically repeat an external operation.
  target=await disposableDatabase({bypassRls:true});
  await target.owner.withAdminSession(async session=>{
   await applyMigrations(session);
   for(const sql of applicationRoleGrants(target.tenantRole))await session.query(sql);
   await session.query("INSERT INTO tenants(tenant_id,name,residency_profile,database_region,storage_region) VALUES($1,'Recovered deletion confirmation','north-america','us-east-1','us-east-1')",[tenantId]);
  });
  const sourceRepository=await createPostgresRepository({pool:tenantPool,tenantId});
  const backup=await createTenantBackup({repository:sourceRepository,encryptionKey:'d'.repeat(64)});
  assert.equal(backup.manifest.digest.tenantData.object_metadata.count,1);
  const restoredPool=target.makeTenantPool();
  const restored=await restoreTenantBackup({archive:backup.archive,encryptionKey:'d'.repeat(64),expectedTenantId:tenantId,closeTarget:false,createTargetRepository:()=>createPostgresRepository({pool:restoredPool,tenantId})});
  try{
   assert.equal((await verifyRestore({restored:restored.repository,manifest:backup.manifest})).verified,true);
   const recoveredStore=createPrivateObjectStore({...options,catalog:createPostgresObjectCatalog({pool:restoredPool,tenantId})});
   assert.deepEqual(await recoveredStore.describe(ref),await store.describe(ref),'the unresolved deletion claim is restored exactly');
   await assert.rejects(()=>recoveredStore.get(ref),/confirmation/);
   await assert.rejects(()=>recoveredStore.setLegalHold(ref,true),/confirmation/);
   assert.equal(removals.length,1,'logical recovery does not automatically invoke the provider');
  }finally{await restored.repository.close();}
  await assert.rejects(()=>store.confirmDeletion(ref),/simulated database finalization outage/);
  assert.equal((await competitor.describe(ref)).state,'deletion_confirming');
  const deleted=await store.confirmDeletion(ref);
  assert.equal(deleted.state,'deleted');assert.ok(deleted.deletedAt);
  assert.deepEqual(removals,Array.from({length:3},()=>[object.objectKey,object.providerVersion]),'every attempt targets exactly the originally claimed provider key and version');
  assert.deepEqual(await competitor.confirmDeletion(ref),deleted,'terminal replay returns the existing receipt without another provider operation');
  assert.equal(removals.length,3);
 }finally{releaseRemoval?.();if(pending)await pending.catch(()=>{});await Promise.all([fixture.cleanup(),target?.cleanup()]);}
});

test('migration 23 expands a populated version 22 catalogue without changing existing object custody rows',async()=>{
 const fixture=await disposableDatabase({bypassRls:true});
 try{
  const tenantId=randomUUID();
  await fixture.owner.withAdminSession(async session=>{
   await applyMigrations(session,{list:MIGRATIONS.slice(0,22)});
   await session.query("INSERT INTO tenants(tenant_id,name,residency_profile,database_region,storage_region) VALUES($1,'Object lifecycle upgrade','north-america','us-east-1','us-east-1')",[tenantId]);
   await session.query(`INSERT INTO object_metadata(tenant_id,object_id,revision,object_key,provider,bucket,namespace,region,residency_profile,custody,content_type,size_bytes,sha256,ciphertext_sha256,encryption_algorithm,encryption_key_id,state,provider_version,legal_hold,retain_until,deleted_at)
    SELECT $1,state,1,'key/'||state,'memory','private','fixture','us-east-1','us-ca','application-managed-key','application/pdf',5,$2,$2,'AES-256-GCM','fixture',state,'version-'||state,state='active',CASE WHEN state='active' THEN current_date+2 ELSE current_date-2 END,CASE WHEN state='deleted' THEN now() ELSE NULL END
    FROM unnest(ARRAY['staged','active','deletion_requested','deleted']) AS state`,[tenantId,'a'.repeat(64)]);
  });
  const snapshot=()=>fixture.owner.withAdminSession(session=>session.query('SELECT to_jsonb(o) AS row FROM object_metadata o ORDER BY object_id')).then(result=>result.rows);
  const before=await snapshot();
  const result=await fixture.owner.withAdminSession(session=>applyMigrations(session,{list:MIGRATIONS.slice(0,23)}));
  assert.deepEqual(result.applied.map(entry=>entry.version),[23]);
  assert.deepEqual(await snapshot(),before,'migration preserves every existing metadata field and lifecycle state');
 }finally{await fixture.cleanup();}
});
