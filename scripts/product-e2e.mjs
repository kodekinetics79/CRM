#!/usr/bin/env node
import {accessSync,constants,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const chromeCandidates=[process.env.CHROME_PATH,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'].filter(Boolean);
const chrome=chromeCandidates.find(path=>{try{accessSync(path,constants.X_OK);return true;}catch{return false;}});
if(!chrome){console.error('Product E2E: no Chrome/Chromium executable found. Set CHROME_PATH.');process.exit(1);}
const required=['src/production/ProductionApp.jsx','server/production/app.js','tests/e2e/product.spec.mjs','tests/e2e/core-journey.mjs','tests/e2e/production-harness.mjs'];
for(const path of required){if(!existsSync(resolve(root,path))){console.error(`Product E2E: required product asset is missing: ${path}`);process.exit(1);}}
if(process.argv.includes('--check')||process.env.PRODUCT_E2E_CHECK_ONLY==='1'||process.argv.includes('--evidence-check')){
 // Compatibility alias --evidence-check is ALSO preflight, never proof of a journey or module admission.
 await chromium.launch({executablePath:chrome,headless:true}).then(browser=>browser.close());
 console.log('Product E2E preflight only: browser launches and required files exist. No database journey ran; no modules certified. Run npm run test:e2e for admitted-core coverage only.');
 process.exit(0);
}
try{
 if(process.argv.includes('--core-task-create')){
  const {runCoreTaskCreate}=await import('../tests/e2e/core-task-create-workflows.mjs');
  console.log(`CORE_TASK_CREATE_RESULT ${JSON.stringify(await runCoreTaskCreate({root,chrome}))}`);
 }else if(process.argv.includes('--core-import-mapping')){
  const {runCoreImportMapping}=await import('../tests/e2e/core-import-mapping-workflows.mjs');
  console.log(`CORE_IMPORT_MAPPING_RESULT ${JSON.stringify(await runCoreImportMapping({root,chrome}))}`);
 }else if(process.argv.includes('--core-tasks')){
  const {runCoreTasks}=await import('../tests/e2e/core-task-workflows.mjs');
  console.log(`CORE_TASKS_RESULT ${JSON.stringify(await runCoreTasks({root,chrome}))}`);
 }else if(process.argv.includes('--core-documents')){
  const {runCoreDocuments}=await import('../tests/e2e/core-document-workflows.mjs');
  console.log(`CORE_DOCUMENTS_RESULT ${JSON.stringify(await runCoreDocuments({root,chrome}))}`);
 }else if(process.argv.includes('--core-links')){
  const {runCoreLinks}=await import('../tests/e2e/core-links-workflows.mjs');
  console.log(`CORE_LINKS_RESULT ${JSON.stringify(await runCoreLinks({root,chrome}))}`);
 }else if(process.argv.includes('--core-acceptance')||process.argv.includes('--core-security')){
  const {runCoreAcceptance}=await import('../tests/e2e/core-acceptance.mjs');
  const result=await runCoreAcceptance({root,chrome,securityOnly:process.argv.includes('--core-security')});
  console.log(`CORE_ACCEPTANCE_RESULT ${JSON.stringify(result)}`);
 }else{
 const {runCoreJourney}=await import('../tests/e2e/core-journey.mjs');
 const result=await runCoreJourney({root,chrome});
 console.log(`PRODUCT_E2E_RESULT ${JSON.stringify(result)}`);
 console.log('Product E2E passed: admitted core only (desktop/mobile login, party creation, reload persistence, viewer denial). No other capability pack is certified.');
 }
}catch(error){
 console.error(`Product E2E failed: ${error.stack||error.message}`);
 process.exitCode=1;
}
