import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {findTestDisciplineViolations} from '../scripts/tdd-gate.mjs';

test('production test discipline reports focused and skipped tests with file and line',async t=>{
 const root=await mkdtemp(join(tmpdir(),'wimblo-tdd-gate-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 await writeFile(join(root,'good.test.js'),[
  "test('ordinary',()=>{assert.equal(1,1);});",
  "const literal='test.skip and describe.only';",
  '// it.skip and test.only are examples only',
  'const template=`test.only ${"it.skip"}`;',
  "assert.match('value',/RAISE EXCEPTION 'test.skip/);"
 ].join('\n'));
 await writeFile(join(root,'focused.test.js'),[
  "test.only('focused test',()=>{});",
  "describe.only('focused suite',()=>{});"
 ].join('\n'));
 await writeFile(join(root,'skipped.test.js'),[
  "test.skip('skipped test',()=>{});",
  "describe.skip('skipped suite',()=>{});",
  "it.skip('skipped case',()=>{});",
  "test('option skip',{skip:true},()=>{});"
 ].join('\n'));

 const result=await findTestDisciplineViolations({root});

 assert.deepEqual(result.focused,['focused.test.js:1','focused.test.js:2']);
 assert.deepEqual(result.skipped,['skipped.test.js:1','skipped.test.js:2','skipped.test.js:3','skipped.test.js:4']);
});

async function project(t,files){
 const root=await mkdtemp(join(tmpdir(),'wimblo-tdd-gate-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 for(const [name,lines] of Object.entries(files))await writeFile(join(root,name),lines.join('\n'));
 return root;
}

test('tests with no assertion are reported with file and line',async t=>{
 const root=await project(t,{
  'empty.test.js':[
   "test('x',()=>{});",
   "it('y',async()=>{ const value=1; console.log(value); });",
   "test('has assert',()=>{ assert.equal(1,1); });",
   "test('has throws',()=>{ assert.throws(()=>{}); });",
   "test('has rejects',async()=>{ await assert.rejects(Promise.reject(new Error('x'))); });",
   "test('has t.assert',t=>{ t.assert.ok(true); });",
   "test('has expect',()=>{ expect(1).toBe(1); });"
  ]
 });
 const result=await findTestDisciplineViolations({root});
 assert.deepEqual(result.assertionFree,['empty.test.js:1','empty.test.js:2']);
});

test('an assertion that only appears in a string or comment does not count',async t=>{
 const root=await project(t,{'fake.test.js':["test('x',()=>{ // assert.equal(1,1)","  const text='assert.ok(true)';","});"]});
 assert.deepEqual((await findTestDisciplineViolations({root})).assertionFree,['fake.test.js:1']);
});

test('the documented helper marker exempts a test that asserts through a helper',async t=>{
 const root=await project(t,{'helper.test.js':[
  "test('via helper',async()=>{ // gate: asserts-via-helper",
  "  await expectRefused(1);",
  "});",
  "test('no marker',async()=>{ await expectRefused(1); });"
 ]});
 assert.deepEqual((await findTestDisciplineViolations({root})).assertionFree,['helper.test.js:4']);
});

test('nested subtests and multi-line bodies are scanned as one test',async t=>{
 const root=await project(t,{'nested.test.js':[
  "test('parent',async t=>{",
  "  await t.test('child',()=>{",
  "    assert.ok(true);",
  "  });",
  "});",
  "describe('suite',()=>{",
  "  it('empty case',()=>{",
  "  });",
  "});"
 ]});
 assert.deepEqual((await findTestDisciplineViolations({root})).assertionFree,['nested.test.js:7']);
});

test('skip-by-absence guarded by process.env inside a test body is reported',async t=>{
 const root=await project(t,{'envskip.test.js':[
  "test('a',()=>{ if(!process.env.DATABASE_URL)return; assert.ok(true); });",
  "test('b',t=>{ if(process.env.CI!=='true'){ t.skip('no db'); return; } assert.ok(true); });",
  "test('c',async()=>{",
  "  if(!process.env.WIMBLO_PG_URL) return;",
  "  assert.ok(true);",
  "});",
  "test('d reads env but never skips',()=>{ const url=process.env.X||'fallback'; assert.equal(url,'fallback'); });",
  "test('e plain early return is fine',()=>{ if(1>2)return; assert.ok(true); });"
 ]});
 const result=await findTestDisciplineViolations({root});
 assert.deepEqual(result.envSkips,['envskip.test.js:1','envskip.test.js:2','envskip.test.js:4']);
 assert.deepEqual(result.assertionFree,[]);
});

test('a test that asserts through a same-file or imported helper is resolved by definition, never assumed',async t=>{
 const root=await project(t,{
  'support.js':[
   'export function mustReject(value){',
   '  assert.equal(value,1);',
   '}',
   'export function noop(value){',
   '  return value;',
   '}'
  ],
  'resolved.test.js':[
   "import {mustReject,noop} from './support.js';",
   'const localCheck=value=>assert.ok(value);',
   'function localNoop(value){',
   '  return value;',
   '}',
   "test('imported asserting helper',()=>{ mustReject(1); });",
   "test('same-file asserting helper',()=>{ localCheck(1); });",
   "test('imported helper that asserts nothing',()=>{ noop(1); });",
   "test('same-file helper that asserts nothing',()=>{ localNoop(1); });",
   "test('method calls are not resolved',()=>{ fixture.mustReject(1); });"
  ]
 });
 assert.deepEqual((await findTestDisciplineViolations({root})).assertionFree,['resolved.test.js:8','resolved.test.js:9','resolved.test.js:10']);
});
