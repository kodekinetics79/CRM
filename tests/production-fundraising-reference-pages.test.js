import test from 'node:test';
import assert from 'node:assert/strict';
import {createFundraisingApi} from '../src/production/fundraisingApi.js';

const clientFor=count=>({request:async path=>{
  const url=new URL(path,'http://localhost'),offset=Number(url.searchParams.get('offset'));
  const length=Math.min(100,Math.max(0,count-offset));
  return {designations:Array.from({length},(_,i)=>({designationId:String(offset+i)}))};
}});

test('large fund lists return all 2,500 designations without a silent 2,000-record cutoff',async()=>{
  const rows=await createFundraisingApi(clientFor(2500)).listAllDesignations();
  assert.equal(rows.length,2500);
  assert.equal(rows.at(-1).designationId,'2499');
});

test('a list larger than the supported limit refuses rather than presenting an incomplete catalogue',async()=>{
  assert.equal((await createFundraisingApi(clientFor(5000)).listAllDesignations()).length,5000);
  await assert.rejects(()=>createFundraisingApi(clientFor(5001)).listAllDesignations(),/too many|limit/i);
});
