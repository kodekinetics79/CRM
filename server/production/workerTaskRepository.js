import {PERSISTENCE_CODES,persistenceFail} from '../persistence/contract.js';
import {runWithAuditSession} from './auditContext.js';

// Worker-only adapter. Handlers derive the actor from the retained gift/milestone,
// never from an HTTP body or a caller-supplied session. Revalidate current authority.
export function createWorkerTaskRepository({tenantPool,crmRepository}){
 return Object.freeze({...crmRepository,async createTask(input){
  const {rows:[principal]}=await tenantPool.withTenantSession(input.tenantId,session=>session.query(
   `SELECT t.status AS tenant_status,
     wimblo_platform.active_membership($1,$2) AS active,
     wimblo_platform.membership_role($1,$2) AS role
    FROM tenants t WHERE t.tenant_id=$1`,[input.tenantId,input.actorIdentityId]));
  if(principal?.tenant_status!=='active'||!principal.active||!['owner','admin','staff'].includes(principal.role))
   persistenceFail(PERSISTENCE_CODES.ISOLATION,'A currently eligible worker task actor is required.',{reason:'worker_actor_ineligible'});
  const trusted={tenantId:input.tenantId,identityId:input.actorIdentityId,
   tenant:{status:principal.tenant_status},membership:{status:'active',role:principal.role},source:'durable-worker'};
  return runWithAuditSession(trusted,()=>crmRepository.createTask(input));
 }});
}
