import {readdir,readFile} from 'node:fs/promises';
import {dirname,relative,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const isTestFile=file=>file.endsWith('.test.js');

async function discover(root){
 const found=[];
 async function visit(directory){
  const entries=await readdir(directory,{withFileTypes:true});
  for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))){
   const path=resolve(directory,entry.name);
   if(entry.isDirectory())await visit(path);
   else if(entry.isFile()&&isTestFile(entry.name))found.push(path);
  }
 }
 await visit(root);
 return found;
}

function canStartRegex(output){
 const prior=output.trimEnd();
 if(!prior)return true;
 if('([{:;,=!?&|+-*%^~<>'.includes(prior.at(-1)))return true;
 return /\b(?:return|throw|case|yield|await|else|do)$/.test(prior);
}

function stripNonCode(source,label){
 if(source.startsWith('#!'))source=source.replace(/^#![^\n]*/,match=>' '.repeat(match.length));
 let output='',state='code',quote='',escaped=false,regexClass=false;
 for(let index=0;index<source.length;index++){
  const char=source[index],next=source[index+1];
  if(state==='line-comment'){
   if(char==='\n'){state='code';output+='\n';}else output+=' ';
   continue;
  }
  if(state==='block-comment'){
   if(char==='*'&&next==='/'){output+='  ';index++;state='code';}
   else output+=char==='\n'?'\n':' ';
   continue;
  }
  if(state==='string'||state==='template'){
   if(escaped){escaped=false;output+=char==='\n'?'\n':' ';continue;}
   if(char==='\\'){escaped=true;output+=' ';continue;}
   if((state==='string'&&char===quote)||(state==='template'&&char==='`')){state='code';output+=' ';continue;}
   output+=char==='\n'?'\n':' ';
   continue;
  }
  if(state==='regex'){
   if(escaped){escaped=false;output+=char==='\n'?'\n':' ';continue;}
   if(char==='\\'){escaped=true;output+=' ';continue;}
   if(char==='['){regexClass=true;output+=' ';continue;}
   if(char===']'&&regexClass){regexClass=false;output+=' ';continue;}
   if(char==='/'&&!regexClass){
    output+=' ';state='code';
    while(/[A-Za-z]/.test(source[index+1]||'')){index++;output+=' ';}
    continue;
   }
   if(char==='\n')throw new Error(`${label}: unclosed regular expression`);
   output+=' ';
   continue;
  }
  if(char==='/'&&next==='/'){state='line-comment';output+='  ';index++;continue;}
  if(char==='/'&&next==='*'){state='block-comment';output+='  ';index++;continue;}
  if(char==='/'&&canStartRegex(output)){state='regex';regexClass=false;output+=' ';continue;}
  if(char==='\''||char==='"'){state='string';quote=char;output+=' ';continue;}
  if(char==='`'){state='template';output+=' ';continue;}
  output+=char;
 }
 if(state==='regex')throw new Error(`${label}: unclosed regular expression`);
 if(state==='string'||state==='template'||state==='block-comment'||escaped)throw new Error(`${label}: unclosed ${state.replace('-',' ')}`);
 return output;
}

function lineAt(source,index){return source.slice(0,index).split('\n').length;}

function locations(source,pattern,label){
 const result=[];
 for(const match of source.matchAll(pattern))result.push(`${label}:${lineAt(source,match.index)}`);
 return result;
}

// A test body must contain an assertion. `// gate: asserts-via-helper` inside the test is the documented opt-out for a
// test whose assertions live in a helper it calls (the marker is read from the original source; comments are stripped from `code`).
export const HELPER_MARKER='gate: asserts-via-helper';
const ASSERTION=/\b(?:assert|expect)\b|\.(?:rejects|throws|doesNotThrow|doesNotReject)\b|\b(?:strictEqual|deepStrictEqual|deepEqual|notStrictEqual|doesNotMatch)\s*\(/;
// `if(<anything mentioning process.env>) return` or `... t.skip(` : a test that quietly does nothing when infrastructure is absent.
const ENV_GUARD=/\bif\s*\((?:[^()]|\([^()]*\))*\bprocess\.env\b(?:[^()]|\([^()]*\))*\)\s*\{?\s*(?:return\b|(?:\w+\.)?skip\s*\()/;

// Helper resolution (within a file, transitively; across a relative import, the imported module's own asserting functions): a test that calls a function whose definition contains an assertion counts as asserting.
// A definition spans from its `function name(` / `const name=` to the next line that starts in column 0, so it covers the
// column-0 helper style used in tests/. Calls on objects (`f.check(...)`) are never resolved, and nothing is assumed by name.
function assertingDefinitions(code){
 const spans=new Map();
 for(const match of code.matchAll(/(?:\bfunction\s+|\b(?:const|let|var)\s+)([A-Za-z_$][\w$]*)/g)){
  const next=code.indexOf('\n',match.index),stop=code.slice(next+1).search(/^[A-Za-z]/m);
  spans.set(match[1],stop<0?code.slice(match.index):code.slice(match.index,next+1+stop));
 }
 // Fixpoint, so a helper that only delegates to another asserting helper (changed -> withheld -> assert) still resolves.
 const names=new Set();
 for(let grew=true;grew;){
  grew=false;
  for(const [name,span] of spans)if(!names.has(name)&&(ASSERTION.test(span)||callsAssertingHelper(span,names))){names.add(name);grew=true;}
 }
 return names;
}

async function importedAssertingNames(path,code,cache){
 const names=new Set();
 for(const match of code.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*(['"])(\.{1,2}\/[^'"]+)\2/g)){
  const target=resolve(dirname(path),match[3]);
  if(!cache.has(target))cache.set(target,await readFile(target,'utf8').then(source=>assertingDefinitions(stripNonCode(source,target))).catch(()=>new Set()));
  for(const part of match[1].split(',')){const [imported,local=imported]=part.trim().split(/\s+as\s+/);if(imported&&cache.get(target).has(imported))names.add(local);}
 }
 return names;
}

function callsAssertingHelper(body,helpers){
 for(const match of body.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g))if(helpers.has(match[1]))return true;
 return false;
}

function testCalls(code){
 const calls=[];
 for(const match of code.matchAll(/(?<![.\w$])(?:test|it)\s*\(/g)){
  const open=match.index+match[0].length-1;
  let depth=0,end=-1;
  for(let index=open;index<code.length;index++){
   if(code[index]==='(')depth++;
   else if(code[index]===')'&&--depth===0){end=index;break;}
  }
  if(end>0)calls.push({start:match.index,end});
 }
 return calls;
}

export async function findTestDisciplineViolations({root,files}={}){
 const base=resolve(root||process.cwd());
 const paths=(files?.length?files.map(file=>resolve(base,file)):await discover(base)).sort();
 const focused=[],skipped=[],assertionFree=[],envSkips=[],importCache=new Map();
 for(const path of paths){
  const label=relative(base,path).replaceAll('\\','/');
  const original=await readFile(path,'utf8'),code=stripNonCode(original,label);
  const helpers=new Set([...assertingDefinitions(code),...await importedAssertingNames(path,original,importCache)]);
  focused.push(...locations(code,/\b(?:test|it|describe)\s*\.\s*only\s*\(/g,label));
  skipped.push(...locations(code,/\b(?:test|it|describe)\s*\.\s*skip\s*\(/g,label));
  skipped.push(...locations(code,/\bskip\s*:\s*true\b/g,label));
  for(const {start,end} of testCalls(code)){
   const body=code.slice(start,end+1),where=`${label}:${lineAt(code,start)}`;
   if(!ASSERTION.test(body)&&!callsAssertingHelper(body,helpers)&&!original.slice(start,end+1).includes(HELPER_MARKER))assertionFree.push(where);
   if(ENV_GUARD.test(body))envSkips.push(`${label}:${lineAt(code,start+body.search(ENV_GUARD))}`);
  }
 }
 return {focused,skipped,assertionFree,envSkips};
}

async function main(){
 const root=resolve(process.cwd(),'tests');
 const result=await findTestDisciplineViolations({root});
 console.log(`TDD discipline: ${result.focused.length} focused, ${result.skipped.length} skipped, ${result.assertionFree.length} without assertions, ${result.envSkips.length} skipped by environment`);
 for(const item of result.focused)console.error(`focused: ${item}`);
 for(const item of result.skipped)console.error(`skipped: ${item}`);
 for(const item of result.assertionFree)console.error(`no assertion (add one, or mark helper-based tests with "// ${HELPER_MARKER}"): ${item}`);
 for(const item of result.envSkips)console.error(`skip-by-absence (process.env guarded return/skip; a missing dependency must fail, not pass): ${item}`);
 if(result.focused.length||result.skipped.length||result.assertionFree.length||result.envSkips.length)process.exitCode=1;
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(error=>{console.error(`TDD discipline check failed: ${error.message}`);process.exitCode=1;});
