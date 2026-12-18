import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {CAPABILITY_CATALOG,createModuleService} from '../server/production/moduleService.js';
import {PERSISTENCE_CODES} from '../server/persistence/contract.js';

const root=new URL('../',import.meta.url);
const read=path=>readFileSync(new URL(path,root),'utf8');

function poolFixture(){
 const rows=new Map(),events=[];
 const session={async query(sql,values=[]){
  if(sql.includes('/*module:lifecycle-lock*/'))return {rows:[{}],rowCount:1};
  if(sql.includes('/*module:list*/'))return {rows:[...rows.values()].map(value=>({...value}))};
  if(sql.includes('/*module:get*/')){const row=rows.get(values[1]);return {rows:row?[{...row}]:[],rowCount:row?1:0};}
  if(sql.includes('/*module:upsert*/')){const previous=rows.get(values[1]),row={tenant_id:values[0],module_key:values[1],state:values[2],config:JSON.parse(values[3]),version:(previous?.version??0)+1,enabled_at:values[2]==='enabled'?(previous?.enabled_at??values[4]):previous?.enabled_at??null,updated_at:values[4]};rows.set(values[1],row);return {rows:[{...row}],rowCount:1};}
  if(sql.includes('/*module:event*/')){events.push({tenantId:values[0],moduleKey:values[2],eventType:values[3],details:JSON.parse(values[5])});return {rows:[],rowCount:1};}
  throw new Error(`Unexpected SQL: ${sql}`);
 }};
 return {rows,events,pool:{withTenantSession:async(_tenant,fn)=>fn(session),withTransaction:async(_tenant,fn)=>fn(session)}};
}

test('only catalog entries with complete implementation evidence are admitted',()=>{
 const available=CAPABILITY_CATALOG.filter(item=>item.implementationStatus==='available');
 assert.deepEqual(available.map(item=>item.code),['core','sales','fundraising','grants']);
 for(const item of available){
  assert.equal(item.implementation?.status,'available',item.code);
  for(const field of ['migrations','routes','tables','ui','e2e']){
   const value=item.implementation?.[field];
   assert.ok(Array.isArray(value)?value.length>0:typeof value==='string'&&value.length>0,`${item.code} lacks ${field}`);
  }
  assert.ok(existsSync(new URL(item.implementation.e2e,root)),`${item.code} E2E evidence file is missing`);
 }
 for(const item of CAPABILITY_CATALOG.filter(item=>item.implementationStatus!=='available')){
  assert.equal(item.implementation?.status,'unavailable',item.code);
  assert.ok(item.implementation?.operatorAction?.length>20,`${item.code} needs an operator action`);
  assert.equal(item.implementation?.routes?.length??0,0,`${item.code} cannot claim mounted routes`);
 }
});

test('the production catalog cannot advertise an incomplete implementation',async()=>{
 const f=poolFixture(),tenantId=randomUUID(),service=createModuleService({tenantPool:f.pool});
 const core=await service.enable({tenantId,code:'core',expectedVersion:0,reason:'admitted core'});
 assert.equal(core.implementationStatus,'available');
 const before=(await service.list(tenantId)).find(item=>item.code==='events');
 assert.equal(before.state,'disabled');
 assert.equal(before.implementationStatus,'unavailable');
 await assert.rejects(()=>service.enable({tenantId,code:'events',expectedVersion:0,reason:'premature events'}),error=>error.code===PERSISTENCE_CODES.CONFLICT&&/admission/i.test(error.message));
 const after=(await service.list(tenantId)).find(item=>item.code==='events');
 assert.equal(after.capabilities.includes('read'),false);
 assert.ok(after.unavailableReason);
 assert.equal(f.events.at(-1).eventType,'enable_failed');
 assert.equal(f.events.at(-1).moduleKey,'events');
});

test('an old enabled row is still non-callable when its implementation is not admitted',async()=>{
 const f=poolFixture(),tenantId=randomUUID(),service=createModuleService({tenantPool:f.pool});
 f.rows.set('events',{tenant_id:tenantId,module_key:'events',state:'enabled',config:{},version:1,enabled_at:'2026-01-01T00:00:00.000Z',updated_at:'2026-01-01T00:00:00.000Z'});
 const events=(await service.list(tenantId)).find(item=>item.code==='events');
 assert.equal(events.state,'enabled');
 assert.equal(events.implementationStatus,'unavailable');
 assert.deepEqual(events.capabilities,[]);
 assert.equal((await service.authorize({tenantId,code:'events',action:'read'})).allowed,false);
});

test('production imports contain no evaluator data layer or synthetic fallback',()=>{
 const files=['server/production/moduleService.js','server/production/app.js','src/production/CrmWorkspace.jsx','src/production/ProductionApp.jsx'];
 for(const file of files){
  const text=read(file);
  assert.doesNotMatch(text,/syntheticEvaluationClient|syntheticFundraising|syntheticGrants|persistence\/sqlite|server\/app\.js/,file);
 }
});
