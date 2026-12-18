#!/usr/bin/env node
import {accessSync,constants,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const chromeCandidates=[process.env.CHROME_PATH,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'].filter(Boolean);
const chrome=chromeCandidates.find(path=>existsSync(path));
if(!chrome){console.error('Product E2E: no Chrome/Chromium executable found. Set CHROME_PATH.');process.exit(1);}
const required=['src/production/ProductionApp.jsx','server/production/app.js','tests/e2e/product.spec.mjs'];
for(const path of required){if(!existsSync(resolve(root,path))){console.error(`Product E2E: required product asset is missing: ${path}`);process.exit(1);}}
if(process.argv.includes('--check')||process.env.PRODUCT_E2E_CHECK_ONLY==='1'||process.argv.includes('--evidence-check')){
 // This mode validates the executable and the exact evidence files, then exits without claiming a browser journey ran.
 await chromium.launch({executablePath:chrome,headless:true}).then(browser=>browser.close());
 console.log('product E2E check passed; use npm run test:e2e for the full disposable-database browser journey');
 process.exit(0);
}
console.error('Product E2E: full journey requires a started disposable PostgreSQL application; use npm run test:e2e once the harness is available.');
process.exit(2);
