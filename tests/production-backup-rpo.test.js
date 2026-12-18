import test from 'node:test';
import assert from 'node:assert/strict';
import {TENANT_TABLES,TENANT_FOUNDATION_TABLES} from '../server/persistence/index.js';
import {evaluateProductionFoundation} from '../scripts/production-foundation-check.mjs';

const evidence=ageSeconds=>({
 runtimeProfile:{valid:true,probed:true},runtimeRoles:{valid:true,distinct:true},schema:{valid:true,currentVersion:17,targetVersion:17,ledgerValid:true},
 rowLevelSecurity:{valid:true,forcedTables:TENANT_TABLES.length+TENANT_FOUNDATION_TABLES.length,expectedTables:TENANT_TABLES.length+TENANT_FOUNDATION_TABLES.length},controlPrivileges:{valid:true},objectStorage:{valid:true,probed:true,privateConfirmed:true},
 mfaKey:{valid:true,probed:true,distinctFromBackup:true},processes:{valid:true,probed:true,webHealthy:true,workerHealthy:true,ageSeconds:30},
 deadLetters:{valid:true,count:0},backup:{valid:true,probed:true,configured:true,privateConfirmed:true,ageSeconds}
});

test('backup readiness accepts the documented 24-hour RPO boundary and refuses one second older',()=>{
 const boundary=24*60*60;
 assert.equal(evaluateProductionFoundation(evidence(boundary),{expectedSchemaVersion:17}).status,'Ready');
 const stale=evaluateProductionFoundation(evidence(boundary+1),{expectedSchemaVersion:17});
 assert.equal(stale.status,'Blocked');
 assert.equal(stale.gates.find(gate=>gate.id==='backup-configuration').reason,'BACKUP_CONFIGURATION_INVALID');
});
