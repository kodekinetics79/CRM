import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyError,PERSISTENCE_CODES} from '../server/persistence/index.js';

test('deadlock_detected and serialization_failure are retryable conflicts, not an unavailable database',()=>{
 for(const [code,message] of [['40P01','deadlock detected'],['40001','could not serialize access due to concurrent update']]){
  const failure=classifyError({code,message});
  assert.equal(failure.code,PERSISTENCE_CODES.CONFLICT,`${code} must be a conflict`);
  assert.equal(failure.detail.pgCode,code);
  assert.equal(failure.detail.transactionRetryable,true,`${code} rolled the whole transaction back; the caller may replay it`);
  // The pool-level retry flag is reserved for failures that prove no statement ran.
  assert.notEqual(failure.detail.retryable,true,`${code} must not be retried by the connection pool`);
 }
});

test('neighbouring failure classes keep their meaning',()=>{
 assert.equal(classifyError({code:'23505',message:'duplicate'}).code,PERSISTENCE_CODES.CONFLICT);
 assert.equal(classifyError({code:'23505',message:'duplicate'}).detail.transactionRetryable,undefined);
 assert.equal(classifyError({code:'55P03',message:'lock timeout'}).code,PERSISTENCE_CODES.TIMEOUT);
 assert.equal(classifyError({code:'57P01',message:'admin shutdown'}).code,PERSISTENCE_CODES.UNAVAILABLE);
 assert.equal(classifyError({code:'XX000',message:'internal error'}).code,PERSISTENCE_CODES.UNAVAILABLE);
});


test('constraint failures preserve their PostgreSQL SQLSTATE for diagnosis',()=>{
 for(const code of ['23514','23503','23502','22P02','22007']){
  const failure=classifyError({code,message:`constraint ${code}`});
  assert.equal(failure.code,PERSISTENCE_CODES.INVALID,code);
  assert.equal(failure.detail.pgCode,code,code);
 }
});
