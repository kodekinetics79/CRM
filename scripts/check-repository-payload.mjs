#!/usr/bin/env node
import {execFileSync} from 'node:child_process';
import {statSync} from 'node:fs';

const files=execFileSync('git',['ls-files','-z'],{encoding:'buffer'}).toString().split('\0').filter(Boolean);
const forbidden=/^(node_modules|dist|dist-evaluation|coverage|playwright-report|test-results|\.vercel|\.worktrees|graphify-out|work|\.superpowers|\.codesight)\//;
const bad=files.filter(path=>forbidden.test(path));
const large=files.map(path=>({path,size:statSync(path).size})).filter(item=>item.size>=512*1024);
if(bad.length||large.length){
 for(const path of bad)console.error(`Tracked generated/local payload: ${path}`);
 for(const item of large)console.error(`Tracked file is at least 512 KiB: ${item.path} (${item.size} bytes)`);
 process.exit(1);
}
console.log(`Repository payload passed: ${files.length} tracked files, no forbidden paths or files at least 512 KiB.`);
