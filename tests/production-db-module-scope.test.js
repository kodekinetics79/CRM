import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createModuleService} from '../server/production/moduleService.js';

// A pool whose "database" has NO row-level security: tenant_modules holds rows for
// several tenants and a statement sees exactly the rows its own predicate selects.
// This is the failure the service must survive: an RLS policy that is missing or
// disabled must not let another tenant's rows decide this tenant's authorization.
function leakyPool(rows){
 const statements=[];
 const session={async query(sql,values=[]){
  statements.push({sql,values});
  if(sql.includes('/*module:lifecycle-lock*/'))return {rows:[{}],rowCount:1};
  if(sql.includes('/*module:list*/')){
   const scoped=/WHERE\s+tenant_id\s*=\s*\$1/i.test(sql);
   return {rows:rows.filter(row=>!scoped||row.tenant_id===values[0]).map(row=>({...row}))};
  }
  if(sql.includes('/*module:get*/'))return {rows:rows.filter(row=>row.tenant_id===values[0]&&row.module_key===values[1]).map(row=>({...row})),rowCount:0};
  throw new Error(`Unexpected SQL: ${sql}`);
 }};
 return {statements,pool:{withTenantSession:async(tenant,fn)=>fn(session),withTransaction:async(tenant,fn)=>fn(session)}};
}
const enabledRow=(tenantId,moduleKey)=>({tenant_id:tenantId,module_key:moduleKey,state:'enabled',config:{},version:1,enabled_at:'2026-01-01T00:00:00.000Z',updated_at:'2026-01-01T00:00:00.000Z'});

test('capability authorization is decided by the requesting tenant only, even if row-level security were absent',async()=>{
 const tenantA=randomUUID(),tenantB=randomUUID();
 const fixture=leakyPool([enabledRow(tenantB,'core'),enabledRow(tenantB,'sales')]);
 const service=createModuleService({tenantPool:fixture.pool});
 assert.equal((await service.authorize({tenantId:tenantA,code:'core',action:'read'})).allowed,false,'tenant B rows granted tenant A access');
 assert.equal((await service.authorize({tenantId:tenantB,code:'core',action:'write'})).allowed,true);
 const list=await service.list(tenantA);
 assert.deepEqual(list.filter(item=>item.state!=='disabled'),[]);
});

test('every module list read passes the tenant id as its first bind parameter',async()=>{
 const tenantA=randomUUID(),fixture=leakyPool([]);
 await createModuleService({tenantPool:fixture.pool}).list(tenantA);
 const reads=fixture.statements.filter(statement=>statement.sql.includes('/*module:list*/'));
 assert.ok(reads.length>=1);
 for(const read of reads){
  assert.match(read.sql,/WHERE\s+tenant_id\s*=\s*\$1/i);
  assert.equal(read.values[0],tenantA);
 }
});

test('dependency admission inside a lifecycle transaction ignores another tenant\'s enabled dependency',async()=>{
 const tenantA=randomUUID(),tenantB=randomUUID();
 const fixture=leakyPool([enabledRow(tenantB,'core')]);
 const service=createModuleService({tenantPool:fixture.pool});
 await assert.rejects(()=>service.enable({tenantId:tenantA,code:'sales',expectedVersion:0,reason:'launch sales'}),/dependency is not enabled: core/i);
 const reads=fixture.statements.filter(statement=>statement.sql.includes('/*module:list*/'));
 assert.ok(reads.length>=1);
 assert.ok(reads.every(read=>read.values[0]===tenantA));
});
