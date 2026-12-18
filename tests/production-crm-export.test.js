import test from 'node:test';
import assert from 'node:assert/strict';
import {csvFromRows,formulaSafeText,createCrmReportingService} from '../server/production/crmReportingService.js';

test('executeReport gives non-export roles a 100-row preview and export roles up to 1000',async()=>{
 const rows=Array.from({length:1001},(_,i)=>({_id:String(i),display_name:`n${i}`}));
 const service=createCrmReportingService({moduleService:{authorize:async()=>({allowed:true})},tenantPool:{withTenantSession:async(_tenant,fn)=>fn({query:async()=>({rows})})}});
 const input=actorRole=>({tenantId:'11111111-1111-4111-8111-111111111111',actorRole,definition:{dataset:'parties',columns:['displayName']}});
 for(const role of ['viewer','staff']){const result=await service.executeReport(input(role));assert.equal(result.rows.length,100,role);assert.equal(result.truncated,true);}
 const admin=await service.executeReport(input('admin'));assert.equal(admin.rows.length,1000);assert.equal(admin.truncated,true);
});

test('formula-safe text neutralizes dangerous first non-whitespace characters',()=>{
 for(const value of ['=1+1',' +SUM(A1:A2)','-2','@cmd','\t=1','\r=1','\n=1'])assert.ok(formulaSafeText(value).includes("'"),value);
 assert.equal(formulaSafeText('ordinary'),'ordinary');
});

test('CSV export is RFC4180 complete and preserves typed numbers',()=>{
 const result=csvFromRows([{name:'=HYPERLINK("x")',note:'a,b\nline',amountCents:12500}],['name','note','amountCents']);
 assert.equal(result.rowCount,1);
 assert.match(result.csv,/^name,note,amountCents\r\n/);
 assert.match(result.csv,/"'=HYPERLINK\(""x""\)"/);
 assert.match(result.csv,/"a,b\nline"/);
 assert.match(result.csv,/,12500\r\n$/);
});

test('CSV export refuses row or byte overflow instead of truncating',()=>{
 assert.throws(()=>csvFromRows(Array.from({length:2},()=>({name:'x'})),['name'],{maxRows:1,maxBytes:100}),/limit/i);
 assert.throws(()=>csvFromRows([{name:'x'.repeat(200)}],['name'],{maxRows:10,maxBytes:50}),/limit/i);
});
