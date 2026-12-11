import test from 'node:test';
import assert from 'node:assert/strict';
import {hashPassword,verifyPassword} from '../server/production/passwordHash.js';

test('hashes carry their own cost, verify, and reject a wrong password',async()=>{
 const stored=await hashPassword('correct horse battery');
 assert.match(stored,/^scrypt-v2:32768:8:3:[a-f0-9]{32}:[a-f0-9]{128}$/);
 assert.equal(await verifyPassword('correct horse battery',stored),true);
 assert.equal(await verifyPassword('wrong',stored),false);
});

test('an older, cheaper cost keeps verifying, so the cost can be raised later without a format change',async()=>{
 const stored=await hashPassword('pw',{N:2**14,r:8,p:5});
 assert.match(stored,/^scrypt-v2:16384:8:5:/);
 assert.equal(await verifyPassword('pw',stored),true);
});

test('malformed or out-of-bounds stored values are refused instead of allocating memory',async()=>{
 const good=await hashPassword('pw'),[,, ,,salt,digest]=good.split(':');
 for(const bad of ['','scrypt-v1:aa:'+digest,`scrypt-v2:1073741824:8:3:${salt}:${digest}`,`scrypt-v2:32768:8:999:${salt}:${digest}`,`scrypt-v2:32767:8:3:${salt}:${digest}`,`scrypt-v2:32768:8:3:${salt}:short`,undefined])
  assert.equal(await verifyPassword('pw',bad),false,String(bad).slice(0,30));
});
