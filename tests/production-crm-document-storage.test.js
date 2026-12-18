import {createS3ObjectBackend} from '../server/persistence/objectStore.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createCrmDocumentStoreFactory} from '../server/production/crmDocumentStorage.js';

const tenantId='7c2f9e10-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const config={documentEncryptionKey:'c'.repeat(64),documentResidencyConfirmed:true,objectStorage:{provider:'s3',region:'us-east-1',bucket:'private-documents',namespace:'test',endpoint:null}};
function fixture({tenant={},readiness={}}={}){
 const seen=[];
 return {seen,config,client:{async send(){throw new Error('No provider I/O expected');}},
  documentStorage:{async verifyReadiness(){return {verified:true,private:true,versioned:true,...config.objectStorage,...readiness};}},
  tenantPool:{async withTenantSession(id,fn){seen.push(id);return fn({async query(sql,params){assert.match(sql,/WHERE tenant_id=\$1/);assert.deepEqual(params,[tenantId]);return {rows:[{status:'active',residency_profile:'north-america',database_region:'us-east-1',storage_region:'us-east-1',...tenant}]};}});}}
 };
}
test('encrypted documents require separate key, placement confirmation and version-capable provider',()=>{
 for(const change of [{documentEncryptionKey:null},{documentResidencyConfirmed:false},{objectStorage:{...config.objectStorage,provider:'neon'}}])
  assert.equal(createCrmDocumentStoreFactory({...fixture(),config:{...config,...change}}),null);
 assert.throws(()=>createCrmDocumentStoreFactory({config}),/readiness verifier/);
});
test('private document factory binds verified custody to current tenant residency',async()=>{
 const input=fixture(),store=await createCrmDocumentStoreFactory(input)(tenantId);
 assert.deepEqual(input.seen,[tenantId]);assert.equal(store.provider,'s3');assert.equal(store.residency.profile,'us-ca');assert.equal(store.residency.custody,'application-managed-key');
 for(const readiness of [{private:false},{versioned:false},{bucket:'other-bucket'},{namespace:'other'},{region:'ca-central-1'},{provider:'neon'}])
  await assert.rejects(()=>createCrmDocumentStoreFactory(fixture({readiness}))(tenantId),/not verified/);
 for(const tenant of [{status:'suspended'},{storage_region:'ca-central-1'},{database_region:'eu-west-1'},{residency_profile:'unknown'}])
  await assert.rejects(()=>createCrmDocumentStoreFactory(fixture({tenant}))(tenantId));
 const inputEndpoint=fixture();inputEndpoint.config={...config,objectStorage:{...config.objectStorage,endpoint:'https://unverified.invalid'}};
 await assert.rejects(()=>createCrmDocumentStoreFactory(inputEndpoint)(tenantId),/custom endpoint/);
});

test('S3 reads require an exact matching provider response version before consuming bytes',async()=>{
 class GetObjectCommand{constructor(input){this.input=input;}}
 let received,consumed=0,responseVersion=null;
 const backend=createS3ObjectBackend({bucket:'private-documents',client:{async send(command){received=command.input;return {VersionId:responseVersion,Body:{async *[Symbol.asyncIterator](){consumed++;yield Buffer.from('private');}}};}}});
 for(const version of [null,'','null','different']){
  responseVersion=version;await assert.rejects(()=>backend.get('key','expected',{GetObjectCommand}),/provider version/);
 }
 assert.equal(consumed,0);responseVersion='expected';assert.equal((await backend.get('key','expected',{GetObjectCommand})).toString(),'private');assert.equal(received.VersionId,'expected');
 await assert.rejects(()=>backend.get('key',null,{GetObjectCommand}),/provider version/);
});
