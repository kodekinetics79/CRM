import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {createPostgresPool,applyMigrations,applicationRoleGrants} from '../../server/persistence/index.js';
import {verifyPopulatedHistoryRecovery} from '../fixtures/postgres-history-recovery.mjs';

const BASE=process.env.WIMBLO_FOUNDATION_VERIFY_PG_URL||'postgres://wimblo_admin:wimblo-foundation@127.0.0.1:57733/wimblo_foundation';
test('populated correction/refund and audit-only facts survive owner recovery with exact identity, correlation and runtime guards',async()=>{
 const parsed=new URL(BASE);
 if(!['127.0.0.1','localhost','[::1]'].includes(parsed.hostname)||parsed.port!=='57733')throw new Error('Recovery checks require loopback PostgreSQL port 57733.');
 const stamp=`${process.pid}_${randomUUID().replaceAll('-','').slice(0,12)}`,ownerRole=`recovery_o_${stamp}`,tenantRole=`recovery_t_${stamp}`;
 const databases=[`recovery_source_${stamp}`,`recovery_target_${stamp}`],password='local-recovery-only',pools=[];
 const admin=createPostgresPool({connectionString:BASE,acquireAttempts:1,connectionTimeoutMs:3000});
 const poolFor=(db,role)=>{const url=new URL(BASE);url.pathname='/'+db;url.username=role;url.password=password;const pool=createPostgresPool({connectionString:url.toString(),max:2});pools.push(pool);return pool;};
 try{
  await admin.withAdminSession(async s=>{
   await s.query(`CREATE ROLE ${ownerRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD '${password}'`);
   await s.query(`CREATE ROLE ${tenantRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${password}'`);
   for(const db of databases)await s.query(`CREATE DATABASE ${db} OWNER ${ownerRole}`);
  });
  const [owner,restoreOwner]=databases.map(db=>poolFor(db,ownerRole));
  for(const pool of [owner,restoreOwner])await pool.withAdminSession(async s=>{await applyMigrations(s);for(const grant of applicationRoleGrants(tenantRole))await s.query(grant);});
  const [tenantPool,restoreTenantPool]=databases.map(db=>poolFor(db,tenantRole));
  await verifyPopulatedHistoryRecovery({owner,restoreOwner,tenantPool,restoreTenantPool});
 }finally{
  for(const pool of pools.reverse())await pool.end();
  await admin.withAdminSession(async s=>{for(const db of databases)await s.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);for(const role of [tenantRole,ownerRole])await s.query(`DROP ROLE IF EXISTS ${role}`);});
  await admin.end();
 }
});
