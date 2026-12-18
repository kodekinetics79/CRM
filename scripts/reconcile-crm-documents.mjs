import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {poolFromEnv} from '../server/persistence/pool.js';
import {listUnpublishedDocumentObjects} from '../server/production/crmDocumentReconciliation.js';

export async function inventoryDocuments(env=process.env){
 const pool=poolFromEnv(env,{max:1});
 try{return await listUnpublishedDocumentObjects({tenantPool:pool,tenantId:env.RECONCILE_TENANT_ID,namespace:env.DOCUMENT_STORAGE_NAMESPACE,limit:Number(env.RECONCILE_LIMIT||100),offset:Number(env.RECONCILE_OFFSET||0)});}
 finally{await pool.end();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 inventoryDocuments().then(result=>process.stdout.write(`${JSON.stringify(result)}\n`)).catch(()=>{process.stderr.write('Private document inventory failed. Check tenant, namespace, pagination and database access.\n');process.exitCode=1;});
}
