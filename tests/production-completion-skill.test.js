import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const root=new URL('../',import.meta.url);
const read=path=>readFileSync(new URL(path,root),'utf8');

test('the repository completion skill enforces end-to-end production evidence and admission',()=>{
 const skill=read('.agents/skills/wimblo-production-completion/SKILL.md'),acceptance=read('.agents/skills/wimblo-production-completion/references/capability-acceptance.md'),plan=read('docs/superpowers/plans/2026-12-18-wimblo-complete-production-product.md');
 assert.match(skill,/forward-only PostgreSQL migrations/);
 assert.match(skill,/synthetic\*\.js/);
 assert.match(skill,/browser journey/);
 assert.match(skill,/implementation, local verification, CI, merge, deployment, and customer acceptance as separate states/);
 assert.match(skill,/moduleService\.js/);
 assert.match(skill,/capability is complete only/);
 for(const capability of ['Events','Volunteer','Marketing','Membership','Service','Payments','Intelligence'])assert.match(acceptance,new RegExp(`\\| ${capability} \\|`));
 assert.match(plan,/migration 30 for Events and migration 31 for Volunteer/);
 assert.match(plan,/migrations 32-34/);
 assert.match(plan,/migrations 35-36/);
});
