#!/usr/bin/env node
import {spawnSync} from 'node:child_process';
import {connect} from 'node:net';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {redactCertificationDiagnostic} from './certification-redaction.mjs';

const PLAN=Object.freeze({
 local:['node --test tests/production-crm-security.test.js tests/production-crm-capacity.test.js tests/production-crm-recovery.test.js','npm run verify:postgres-foundation','npm run verify:postgres-boundaries','npm run test:postgres','npm run verify:postgres','npm test','npm run build','npm run check:bundle-provenance','npm run build:synthetic-evaluation','npm audit --audit-level=high','npm run test:discipline'],
 // Steps that prove nothing unless a real server answers. `npm run verify:postgres` is the only real backup/restore/readback path
 // (tenant backup, restore into a second database, reconciliation against MinIO); it is never replaced by an in-process stand-in.
 requiresInfrastructure:['npm run verify:postgres-foundation','npm run verify:postgres-boundaries','npm run test:postgres','npm run verify:postgres'],
 external:['browser acceptance','configured deployment readiness','provider backup and restore','customer UAT and acceptance']
});

// Endpoints each infrastructure step reads, with the loopback defaults the verifier scripts themselves use.
const REQUIREMENTS=Object.freeze({
 'npm run verify:postgres-foundation':[{kind:'postgres',env:'WIMBLO_FOUNDATION_VERIFY_PG_URL',fallback:'postgres://127.0.0.1:57733/',skip:'skipped-requires-postgres'}],
 'npm run verify:postgres-boundaries':[{kind:'postgres',env:'WIMBLO_FOUNDATION_VERIFY_PG_URL',fallback:'postgres://127.0.0.1:57733/',skip:'skipped-requires-postgres'}],
 'npm run test:postgres':[{kind:'postgres',env:'WIMBLO_PG_URL',fallback:'postgres://127.0.0.1:57900/',skip:'skipped-requires-postgres'}],
 'npm run verify:postgres':[
  {kind:'postgres',env:'WIMBLO_VERIFY_PG_URL',fallback:'postgres://127.0.0.1:57733/',skip:'skipped-requires-postgres'},
  {kind:'object-storage',env:'WIMBLO_VERIFY_S3_ENDPOINT',fallback:'http://127.0.0.1:57734',skip:'skipped-requires-object-storage'}
 ]
});

const json=value=>process.stdout.write(`${JSON.stringify(value)}\n`);

function tcpReachable(host,port,timeoutMs=2000){
 return new Promise(done=>{
  const socket=connect({host,port});
  const finish=reachable=>{socket.destroy();done(reachable);};
  socket.setTimeout(timeoutMs,()=>finish(false));
  socket.once('connect',()=>finish(true));
  socket.once('error',()=>finish(false));
 });
}

// Returns null when the step needs nothing or everything it needs answers, else the fixed skipped-* status.
export async function probeStepRequirements(command,env=process.env,reachable=tcpReachable){
 for(const need of REQUIREMENTS[command]||[]){
  let target;
  try{target=new URL(env[need.env]||need.fallback);}catch{return need.skip;}
  const port=Number(target.port)||(target.protocol==='https:'?443:target.protocol==='http:'?80:5432);
  if(!await reachable(target.hostname,port))return need.skip;
 }
 return null;
}

export function summarizeCertification(steps){
 const failed=steps.some(step=>step.status==='failed'),skipped=steps.some(step=>step.status.startsWith('skipped'));
 const status=failed?'failed':skipped?'incomplete':'locally-certified';
 return {status,exitCode:status==='locally-certified'?0:status==='failed'?1:3,steps,externalEvidence:'not-observed'};
}

function runCommand(command){
 const [program,...args]=command.split(' '),result=spawnSync(program,args,{encoding:'utf8',env:process.env,maxBuffer:64*1024*1024});
 if(result.stdout)process.stdout.write(redactCertificationDiagnostic(result.stdout));
 if(result.stderr)process.stderr.write(redactCertificationDiagnostic(result.stderr));
 if(result.error)process.stderr.write(`${redactCertificationDiagnostic(result.error.message)}\n`);
 return result.status??1;
}

async function runCertification(){
 const steps=[];
 for(const command of PLAN.local){
  const skip=await probeStepRequirements(command);
  if(skip){steps.push({command,status:skip});continue;}
  const status=runCommand(command);
  steps.push({command,status:status===0?'passed':'failed'});
  if(status!==0)break;
 }
 const summary=summarizeCertification(steps);
 json(summary);
 process.exitCode=summary.exitCode;
}

async function main(){
 const mode=process.argv[2];
 if(mode==='--plan')json(PLAN);
 else if(mode==='--verify-postgres')process.exitCode=runCommand('npm run verify:postgres');
 else if(mode===undefined)await runCertification();
 else{process.stderr.write('Unknown certification mode.\n');process.exitCode=2;}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main();
