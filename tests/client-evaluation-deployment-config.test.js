import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');

test('client evaluation has an explicit start command and a Vercel build that never proxies to a backend',()=>{
 const pkg=JSON.parse(readFileSync(resolve(root,'package.json'),'utf8'));
 assert.equal(pkg.scripts['start:evaluation'],'NODE_ENV=evaluation node server/index.js');
 assert.equal(pkg.scripts['build:synthetic-evaluation'],'VITE_WIMBLO_APP_MODE=synthetic-evaluation vite build --outDir dist-evaluation');
 const vercel=JSON.parse(readFileSync(resolve(root,'vercel.json'),'utf8'));
 assert.equal(vercel.buildCommand,'npm run build:synthetic-evaluation');
 assert.equal(vercel.outputDirectory,'dist-evaluation');
 assert.equal(JSON.stringify(vercel.rewrites||[]).includes('onrender.com'),false);
 assert.deepEqual((vercel.rewrites||[]).filter(rule=>/^\/api\b/.test(rule.source)),[]);
 const app=readFileSync(resolve(root,'src/App.jsx'),'utf8');
 assert.match(app,/reset[^<]{0,80}restart/i);
});

test('no checked-in Vercel proxy template points the UI at an onrender.com backend',()=>{
 const template=resolve(root,'deploy/vercel-proxy.template.json');
 if(existsSync(template))assert.equal(readFileSync(template,'utf8').includes('onrender.com'),false);
});
