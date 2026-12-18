import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {checkBundleProvenance} from '../scripts/check-bundle-provenance.mjs';

async function distWith(t,files){
 const root=await mkdtemp(join(tmpdir(),'wimblo-provenance-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(join(root,'assets'),{recursive:true});
 for(const [name,body] of Object.entries(files))await writeFile(join(root,'assets',name),body);
 return root;
}

test('a SaaS client bundle passes the provenance check',async t=>{
 const dist=await distWith(t,{'index-a.js':'x="Sign-out not confirmed"','vendor.js':'y=1'});
 assert.deepEqual(await checkBundleProvenance(dist),{ok:true,problems:[]});
});

test('a bundle built from the legacy evaluator is rejected',async t=>{
 const dist=await distWith(t,{'index-a.js':'x="Sign-out not confirmed"; y="About 1,622 representative designations"'});
 const result=await checkBundleProvenance(dist);
 assert.equal(result.ok,false);
 assert.match(result.problems.join('\n'),/legacy evaluator/i);
});

test('synthetic business datasets in a separate production chunk are rejected',async t=>{
 for(const marker of ['Northstar Synthetic Foundation','Literacy programme 2027 (Synthetic)','Riverbend Community Fund (Synthetic)']){
  const dist=await distWith(t,{'index-a.js':'x="Sign-out not confirmed"','unexpected-data.js':JSON.stringify(marker)});
  const result=await checkBundleProvenance(dist);
  assert.equal(result.ok,false,marker);
  assert.match(result.problems.join('\n'),/synthetic business data/i);
 }
});

test('a bundle without the SaaS client marker is rejected, and an empty dist is not vacuously fine',async t=>{
 const missing=await checkBundleProvenance(await distWith(t,{'index-a.js':'x=1'}));
 assert.equal(missing.ok,false);
 assert.match(missing.problems.join('\n'),/Sign-out not confirmed/);
 const empty=await checkBundleProvenance(await distWith(t,{}));
 assert.equal(empty.ok,false);
 assert.match(empty.problems.join('\n'),/no JavaScript assets/i);
});

test('the command line exits non-zero for a bad dist and zero for a good one',async t=>{
 const run=dist=>spawnSync(process.execPath,['scripts/check-bundle-provenance.mjs',dist],{cwd:new URL('../',import.meta.url),encoding:'utf8'});
 assert.equal(run(await distWith(t,{'a.js':'"Sign-out not confirmed"'})).status,0);
 assert.notEqual(run(await distWith(t,{'a.js':'nothing'})).status,0);
});
