import {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';
import {createS3ObjectBackend,createPostgresObjectCatalog,createPrivateObjectStore} from '../persistence/objectStore.js';
import {resolveResidency} from '../persistence/residency.js';
import {PERSISTENCE_CODES,persistenceFail} from '../persistence/contract.js';

// A separate key and verified, versioned storage are prerequisites for private
// documents. The older Neon adapter has no exact-version guarantee.
export function createCrmDocumentStoreFactory({config,tenantPool,documentStorage,client=null,production=true}={}){
 const storage=config?.objectStorage;
 if(!config?.documentEncryptionKey||!config.documentResidencyConfirmed||storage?.provider!=='s3')return null;
 if(typeof documentStorage?.verifyReadiness!=='function')throw new TypeError('Private documents require a storage readiness verifier.');
 const s3=client||new S3Client({region:storage.region,credentials:storage.credentials,...(storage.endpoint?{endpoint:storage.endpoint,forcePathStyle:true}:{})});
 const backend=createS3ObjectBackend({client:s3,bucket:storage.bucket});
 return async tenantId=>{
  const readiness=await documentStorage.verifyReadiness();
  if(!readiness?.verified||!readiness.private||!readiness.versioned||readiness.provider!=='s3'||readiness.bucket!==storage.bucket||readiness.namespace!==storage.namespace||readiness.region!==storage.region)
   persistenceFail(PERSISTENCE_CODES.UNAVAILABLE,'Private versioned document storage is not verified.');
  const tenant=await tenantPool.withTenantSession(tenantId,async session=>{
   const {rows}=await session.query('SELECT residency_profile,database_region,storage_region,status FROM tenants WHERE tenant_id=$1',[tenantId]);return rows[0];
  });
  if(!tenant||tenant.status!=='active'||tenant.storage_region!==storage.region)persistenceFail(PERSISTENCE_CODES.UNAVAILABLE,'Private storage does not match the active tenant residency configuration.');
  const residency=resolveResidency({profile:tenant.residency_profile==='north-america'?'us-ca':tenant.residency_profile,databaseRegion:tenant.database_region,storageRegion:tenant.storage_region,custody:'application-managed-key',endpoint:storage.endpoint,residencyConfirmed:config.documentResidencyConfirmed,production});
  return createPrivateObjectStore({backend,catalog:createPostgresObjectCatalog({pool:tenantPool,tenantId}),residency,encryptionKey:config.documentEncryptionKey,namespace:storage.namespace,bucket:storage.bucket,commands:{PutObjectCommand,GetObjectCommand,DeleteObjectCommand}});
 };
}
