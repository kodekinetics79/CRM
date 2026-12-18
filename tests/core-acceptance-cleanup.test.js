import test from 'node:test';
import assert from 'node:assert/strict';
import {closeCoreAcceptance} from './e2e/core-acceptance.mjs';

test('browser shutdown failure still attempts disposable database and artifact cleanup',async()=>{
 const calls=[],browserError=new Error('Browser close failed');
 await assert.rejects(()=>closeCoreAcceptance({close:async()=>{calls.push('browser');throw browserError;}},async()=>{calls.push('harness');}),error=>{assert.deepEqual(error.errors,[browserError]);return true;});
 assert.deepEqual(calls,['browser','harness']);
});

test('cleanup retains both failures and succeeds for unallocated resources',async()=>{
 const browserError=new Error('Browser close failed'),harnessError=new Error('Harness cleanup failed');
 await assert.rejects(()=>closeCoreAcceptance({close:async()=>{throw browserError;}},async()=>{throw harnessError;}),error=>{assert.deepEqual(error.errors,[browserError,harnessError]);return true;});
 await assert.doesNotReject(()=>closeCoreAcceptance(undefined,undefined));
});
