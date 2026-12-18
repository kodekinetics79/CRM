#!/usr/bin/env node
// Asserts the ordinary production build emitted the SaaS client, not the legacy evaluator.
// This used to run `npm run build` inside a node --test unit test (about 64 s, rewriting dist/);
// it now inspects an already-built dist and runs as a CI step after the build.
//   node scripts/check-bundle-provenance.mjs [dist-dir]   (default: dist)
import {readdir,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const REQUIRED='Sign-out not confirmed';
const FORBIDDEN='About 1,622 representative designations';
// Sentinels from each separate evaluation dataset. Inspect every emitted chunk;
// a production entrypoint alone does not prove evaluation data was excluded.
const SYNTHETIC_DATA=['Northstar Synthetic Foundation','Literacy programme 2027 (Synthetic)','Riverbend Community Fund (Synthetic)'];

export async function checkBundleProvenance(distDir='dist'){
 const assets=join(resolve(distDir),'assets');
 let names;
 try{names=(await readdir(assets)).filter(name=>name.endsWith('.js'));}catch{names=[];}
 if(!names.length)return {ok:false,problems:[`no JavaScript assets found in ${join(distDir,'assets')}; run the production build first`]};
 const code=(await Promise.all(names.map(name=>readFile(join(assets,name),'utf8')))).join('\n');
 const problems=[];
 if(!code.includes(REQUIRED))problems.push(`bundle does not contain the SaaS client marker "${REQUIRED}"`);
 if(code.includes(FORBIDDEN))problems.push('bundle contains the legacy evaluator marker; the production build emitted the legacy evaluator');
 if(SYNTHETIC_DATA.some(marker=>code.includes(marker)))problems.push('bundle contains synthetic business data reserved for evaluation');
 return {ok:problems.length===0,problems};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const result=await checkBundleProvenance(process.argv[2]||'dist');
 if(result.ok)console.log('Bundle provenance: SaaS client confirmed.');
 else{for(const problem of result.problems)console.error(`Bundle provenance: ${problem}`);process.exitCode=1;}
}
