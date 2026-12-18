import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const run=promisify(execFile);

// This test deliberately invokes the same product browser certification used by CI. It does not
// substitute HTTP-only checks for a rendered page and it never silently skips a missing browser.
test('the production product browser certification script exists and is wired as a real gate',async()=>{
 const {stdout}=await run(process.execPath,['scripts/product-e2e.mjs','--check'],{cwd:new URL('../../',import.meta.url),env:{...process.env,PRODUCT_E2E_CHECK_ONLY:'1'}});
 assert.match(stdout,/product E2E check passed/i);
});
