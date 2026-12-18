import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const person={partyId:'20000000-0000-4000-8000-000000000001',displayName:'Saved person',partyType:'person'};
const organization={partyId:'20000000-0000-4000-8000-000000000002',displayName:'Saved organization',partyType:'organization'};
const link={relationshipId:'30000000-0000-4000-8000-000000000001',fromPartyId:person.partyId,toPartyId:organization.partyId,type:'employee',effectiveFrom:'2026-12-01',effectiveTo:null,status:'active',version:1};
function harness(client,extra={}){
 let index=0;const state=[],deps=[],cleanups=[];let effects=[];
 const mock={...React,useState(initial){const i=index++;if(!(i in state))state[i]=typeof initial==='function'?initial():initial;return [state[i],value=>{state[i]=typeof value==='function'?value(state[i]):value;}];},useRef(initial){const i=index++;return state[i]??={current:initial};},useEffect(fn,next){const i=index++;if(!deps[i]||next.some((value,j)=>!Object.is(value,deps[i][j])))effects.push(()=>{cleanups[i]?.();deps[i]=next;cleanups[i]=fn();});}};
 const module={exports:{}};
 const code=transformSync(readFileSync(new URL('../src/production/RelationshipLinks.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs'}).code;
 new Function('require','module','exports',code)(id=>{assert.equal(id,'react');return mock;},module,module.exports);
 const props={client,party:person,writable:true,...extra};
 return {props,render(){index=0;effects=[];const tree=module.exports.default(props);for(const effect of effects)effect();return tree;},unmount(){for(const cleanup of cleanups)cleanup?.();}};
}
function find(node,predicate){if(!node||typeof node!=='object')return null;if(predicate(node))return node;for(const child of React.Children.toArray(node.props?.children)){const match=find(child,predicate);if(match)return match;}return null;}
const form=(tree,name)=>find(tree,node=>node.type==='form'&&node.props['aria-label']===name);
const field=(tree,name)=>find(tree,node=>node.props?.name===name);
const button=(tree,name)=>find(tree,node=>node.type==='button'&&React.Children.toArray(node.props.children).includes(name));
const html=tree=>renderToStaticMarkup(tree);
const change=(h,name,value)=>field(h.render(),name).props.onChange({target:{name,value}});
const submit=async(h,name)=>{await form(h.render(),name).props.onSubmit({preventDefault(){}});await flush();};
function api(rows=[]){const calls=[];return {calls,request:async(path,options={})=>{calls.push({path,...options});if(options.method)throw new Error('Unexpected mutation');if(path.startsWith('/crm/relationships?'))return {relationships:rows};if(path.startsWith('/crm/parties?'))return {parties:[person,organization]};if(path===`/crm/parties/${organization.partyId}`)return {party:organization};if(path===`/crm/parties/${person.partyId}`)return {party:person};throw new Error(path);}};}
async function ready(client,extra){const h=harness(client,extra);h.render();await flush();return h;}
async function draft(h){await submit(h,'Search link parties');change(h,'toPartyId',organization.partyId);change(h,'type','employee');change(h,'effectiveFrom','2026-12-01');}

test('loads bounded both-direction links and authenticated names, displays dates/status/version',async()=>{
 const client=api([link,{...link,relationshipId:'incoming',fromPartyId:organization.partyId,toPartyId:person.partyId,type:'partner'}]);
 const h=harness(client);assert.match(html(h.render()),/Loading relationship links/);await flush();const markup=html(h.render());
 assert.match(client.calls[0].path,/partyId=.*&direction=both&limit=20&offset=0/);
 for(const value of ['Saved organization','Outgoing','Incoming','2026-12-01','active','Version 1'])assert.ok(markup.includes(value),value);
 assert.equal(client.calls.filter(call=>call.path===`/crm/parties/${organization.partyId}`).length,1);
});

test('creates only with a chosen actual API party and retains draft on validation failure',async()=>{
 const client=api();let reject=true;const read=client.request;
 client.request=async(path,options={})=>{if(options.method){client.calls.push({path,...options});if(reject)throw Object.assign(new Error('Validation rejected'),{status:400});return {relationship:link};}return read(path,options);};
 const h=await ready(client);await draft(h);await submit(h,'Create relationship link');
 assert.match(html(h.render()),/Validation rejected/);assert.equal(field(h.render(),'toPartyId').props.value,organization.partyId);assert.equal(field(h.render(),'effectiveFrom').props.value,'2026-12-01');
 assert.deepEqual(client.calls.find(call=>call.method==='POST').body,{fromPartyId:person.partyId,toPartyId:organization.partyId,type:'employee',effectiveFrom:'2026-12-01',status:'active'});
 reject=false;await submit(h,'Create relationship link');assert.match(html(h.render()),/Relationship link created/);
 assert.equal(field(h.render(),'effectiveFrom').props.value,'');
});

test('rejects self/unknown choices and invalid calendar/date ranges without requests',async()=>{
 const client=api(),h=await ready(client);await submit(h,'Search link parties');change(h,'toPartyId',person.partyId);change(h,'effectiveFrom','2026-12-01');await submit(h,'Create relationship link');
 assert.equal(client.calls.some(call=>call.method),false);
 change(h,'toPartyId','not-an-api-party');await submit(h,'Create relationship link');assert.equal(client.calls.some(call=>call.method),false);
 change(h,'toPartyId',organization.partyId);change(h,'effectiveFrom','2026-02-30');await submit(h,'Create relationship link');assert.equal(client.calls.some(call=>call.method),false);
 change(h,'effectiveFrom','2026-12-01');change(h,'status','ended');change(h,'effectiveTo','2026-11-30');await submit(h,'Create relationship link');assert.equal(client.calls.some(call=>call.method),false);
 assert.match(html(h.render()),/End date must/);
});

test('ends with strict expected-version body and reactivates with null end date',async()=>{
 const client=api([link]),read=client.request;client.request=async(path,options={})=>{if(options.method){client.calls.push({path,...options});return {relationship:{...link,status:options.body.status,effectiveTo:options.body.effectiveTo,version:options.body.expectedVersion+1}};}return read(path,options);};
 const h=await ready(client);button(h.render(),'End link').props.onClick();change(h,'endDate','2026-12-18');change(h,'reason','Employment ended by agreement');await submit(h,'Change relationship link');
 assert.deepEqual(client.calls.find(call=>call.method==='PATCH').body,{expectedVersion:1,status:'ended',effectiveTo:'2026-12-18',reason:'Employment ended by agreement'});
 button(h.render(),'Reactivate link').props.onClick();change(h,'reason','Employment resumed by agreement');await submit(h,'Change relationship link');
 assert.deepEqual(client.calls.filter(call=>call.method==='PATCH')[1].body,{expectedVersion:2,status:'active',effectiveTo:null,reason:'Employment resumed by agreement'});
});

test('stale update blocks resubmit, reload retains draft, requires review and explicit retry',async()=>{
 const client=api([link]),read=client.request;let version=1;client.request=async(path,options={})=>{if(options.method){client.calls.push({path,...options});if(version===1){version=2;throw Object.assign(new Error('Stale'),{status:409});}return {relationship:{...link,...options.body,version:3}};}if(path.startsWith('/crm/relationships?'))return {relationships:[{...link,version}]};return read(path,options);};
 const h=await ready(client);button(h.render(),'End link').props.onClick();change(h,'endDate','2026-12-18');change(h,'reason','Reason preserved for explicit retry');await submit(h,'Change relationship link');
 assert.match(html(h.render()),/changed elsewhere/);await submit(h,'Change relationship link');assert.equal(client.calls.filter(call=>call.method).length,1);
 await button(h.render(),'Reload links for review').props.onClick();await flush();assert.equal(field(h.render(),'reason').props.value,'Reason preserved for explicit retry');assert.equal(field(h.render(),'endDate').props.value,'2026-12-18');
 assert.match(html(h.render()),/Version 2/);assert.equal(client.calls.filter(call=>call.method).length,1);await submit(h,'Change relationship link');assert.equal(client.calls.filter(call=>call.method).length,1);
 button(h.render(),'I reviewed the current link').props.onClick();await submit(h,'Change relationship link');assert.equal(client.calls.filter(call=>call.method)[1].body.expectedVersion,2);
});

test('bounded row and party search pagination never silently truncates or accumulates options',async()=>{
 const client=api(),read=client.request;client.request=async(path,options={})=>{if(path.startsWith('/crm/relationships?')){client.calls.push({path});return {relationships:new URL(path,'http://local').searchParams.get('offset')==='0'?Array.from({length:20},(_,i)=>({...link,relationshipId:`link-${i}`})):[]};}if(path.startsWith('/crm/parties?')){client.calls.push({path});return {parties:Array.from({length:20},(_,i)=>({...organization,partyId:`party-${i}`,displayName:`Search result ${i}`}))};}return read(path,options);};
 const h=await ready(client);await button(h.render(),'Next links').props.onClick();await flush();assert.ok(client.calls.some(call=>call.path.includes('offset=20')));assert.match(html(h.render()),/No links on this page/);assert.ok(button(h.render(),'Previous links'));
 change(h,'partySearch','Saved & real');await submit(h,'Search link parties');await button(h.render(),'Next parties').props.onClick();await flush();
 const searchCalls=client.calls.filter(call=>call.path.startsWith('/crm/parties?'));assert.equal(searchCalls.length,2);const query=new URL(searchCalls[1].path,'http://local').searchParams;assert.equal(query.get('search'),'Saved & real');assert.equal(query.get('limit'),'20');assert.equal(query.get('offset'),'20');
});

test('failed list is not empty, retry succeeds, read-only has no forms or mutations',async()=>{
 const client=api();let failed=true;const read=client.request;client.request=async(path,options)=>{if(failed)throw new Error('Access denied');return read(path,options);};
 const h=await ready(client,{writable:false});assert.match(html(h.render()),/Access denied/);assert.doesNotMatch(html(h.render()),/No relationship links/);failed=false;await button(h.render(),'Retry links').props.onClick();await flush();
 const markup=html(h.render());assert.match(markup,/read-only/);assert.match(markup,/No relationship links/);assert.doesNotMatch(markup,/<form/);assert.equal(client.calls.some(call=>call.method),false);
});

test('party switching ignores old reads, mutations and captured submit callbacks',async()=>{
 const client=api(),pending=deferred(),read=client.request;client.request=async(path,options={})=>{if(options.method){client.calls.push({path,...options});return pending.promise;}return read(path,options);};
 const h=await ready(client);await draft(h);const oldSubmit=form(h.render(),'Create relationship link').props.onSubmit,promise=oldSubmit({preventDefault(){}});
 h.props.party=organization;h.render();await flush();await oldSubmit({preventDefault(){}});pending.resolve({relationship:link});await promise;await flush();
 assert.equal(client.calls.filter(call=>call.method).length,1);assert.equal(field(h.render(),'effectiveFrom').props.value,'');assert.doesNotMatch(html(h.render()),/Relationship link created/);
});

test('malformed calendar input produces validation feedback rather than throwing',async()=>{
 const client=api(),h=await ready(client);await draft(h);
 for(const value of ['2026-13-01','2026-00-10','2026-01-00']){change(h,'effectiveFrom',value);await submit(h,'Create relationship link');assert.match(html(h.render()),/valid start date/);}
 assert.equal(client.calls.some(call=>call.method),false);
});

test('search failure retains selection and draft, retries the failed query',async()=>{
 const client=api(),h=await ready(client);await draft(h);const read=client.request;let fail=true;
 client.request=async(path,options)=>{if(path.startsWith('/crm/parties?')&&fail)throw new Error('Party search unavailable');return read(path,options);};
 change(h,'partySearch','Unavailable query');await submit(h,'Search link parties');assert.match(html(h.render()),/Party search unavailable/);assert.equal(field(h.render(),'toPartyId').props.value,organization.partyId);assert.equal(field(h.render(),'effectiveFrom').props.value,'2026-12-01');
 fail=false;await button(h.render(),'Retry party search').props.onClick();await flush();assert.ok(client.calls.at(-1).path.includes('search=Unavailable%20query'));
});

test('late link and party search responses cannot overwrite a new party scope',async()=>{
 const oldLinks=deferred(),oldSearch=deferred(),client=api(),read=client.request;let delay=false;
 client.request=(path,options)=>{if(delay&&path.includes(`partyId=${person.partyId}`))return oldLinks.promise;if(delay&&path.startsWith('/crm/parties?'))return oldSearch.promise;return read(path,options);};
 const h=await ready(client);delay=true;const listPending=button(h.render(),'Reload links').props.onClick(),searchPending=form(h.render(),'Search link parties').props.onSubmit({preventDefault(){}});
 h.props.party=organization;h.render();await flush();delay=false;oldLinks.resolve({relationships:[link]});oldSearch.resolve({parties:[person]});await Promise.all([listPending,searchPending]);await flush();
 const markup=html(h.render());assert.match(markup,/No relationship links saved/);assert.doesNotMatch(markup,/Outgoing|Incoming|Search result|Party search page/);
});

test('read-only saved links expose history but no lifecycle actions or search',async()=>{
 const client=api([link]),h=await ready(client,{writable:false});const markup=html(h.render());
 assert.match(markup,/Saved organization/);assert.equal(button(h.render(),'End link'),null);assert.equal(form(h.render(),'Create relationship link'),null);assert.equal(form(h.render(),'Search link parties'),null);
});

test('end validation and duplicate submit protection prevent invalid and concurrent writes',async()=>{
 const client=api([link]),h=await ready(client),pending=deferred();button(h.render(),'End link').props.onClick();change(h,'endDate','2026-11-30');change(h,'reason','A legitimate ending reason');await submit(h,'Change relationship link');assert.equal(client.calls.some(call=>call.method),false);
 change(h,'endDate','2026-12-18');change(h,'reason','short');await submit(h,'Change relationship link');assert.equal(client.calls.some(call=>call.method),false);
 change(h,'reason','A legitimate ending reason');const read=client.request;client.request=(path,options={})=>{if(options.method){client.calls.push({path,...options});return pending.promise;}return read(path,options);};
 const handler=form(h.render(),'Change relationship link').props.onSubmit;const first=handler({preventDefault(){}});await handler({preventDefault(){}});assert.equal(client.calls.filter(call=>call.method).length,1);pending.resolve({relationship:{...link,status:'ended',effectiveTo:'2026-12-18',version:2}});await first;
});

test('duplicate active edge conflict preserves reactivation draft and never announces success',async()=>{
 const ended={...link,status:'ended',effectiveTo:'2026-12-18',version:2},client=api([ended]),read=client.request;
 client.request=async(path,options={})=>{if(options.method){client.calls.push({path,...options});throw Object.assign(new Error('Duplicate active link'),{status:409});}return read(path,options);};
 const h=await ready(client);button(h.render(),'Reactivate link').props.onClick();change(h,'reason','Reactivation after staff review');await submit(h,'Change relationship link');
 assert.equal(field(h.render(),'reason').props.value,'Reactivation after staff review');assert.match(html(h.render()),/changed elsewhere or is locked/);assert.doesNotMatch(html(h.render()),/Relationship link reactivated\./);
 await button(h.render(),'Reload links for review').props.onClick();await flush();button(h.render(),'I reviewed the current link').props.onClick();await submit(h,'Change relationship link');
 assert.equal(client.calls.filter(call=>call.method).length,2);assert.deepEqual(client.calls.filter(call=>call.method)[1].body,{expectedVersion:2,status:'active',effectiveTo:null,reason:'Reactivation after staff review'});assert.doesNotMatch(html(h.render()),/Relationship link reactivated\./);
});

test('active creation preserves an explicitly entered scheduled end date',async()=>{
 const client=api(),read=client.request;client.request=async(path,options={})=>{if(options.method){client.calls.push({path,...options});return {relationship:link};}return read(path,options);};
 const h=await ready(client);await draft(h);change(h,'effectiveTo','2027-01-01');await submit(h,'Create relationship link');assert.equal(client.calls.find(call=>call.method).body.effectiveTo,'2027-01-01');assert.equal(client.calls.find(call=>call.method).body.status,'active');
});

test('a stale reload cannot authorize a now-ended or merged link transition',async()=>{
 for(const status of ['ended','merged']){
  const client=api([link]),read=client.request;let conflicted=false;
  client.request=async(path,options={})=>{if(options.method){conflicted=true;client.calls.push({path,...options});throw Object.assign(new Error('Stale'),{status:409});}if(path.startsWith('/crm/relationships?'))return {relationships:[{...link,status:conflicted?status:'active',version:conflicted?2:1}]};return read(path,options);};
  const h=await ready(client);button(h.render(),'End link').props.onClick();change(h,'endDate','2026-12-18');change(h,'reason','Preserve this requested ending');await submit(h,'Change relationship link');await button(h.render(),'Reload links for review').props.onClick();await flush();
  assert.equal(button(h.render(),'I reviewed the current link').props.disabled,true);assert.match(html(h.render()),/no longer supports this change/);await submit(h,'Change relationship link');assert.equal(client.calls.filter(call=>call.method).length,1);
 }
});

test('failed conflict reload retains draft and retry remains blocked until successful review',async()=>{
 const client=api([link]),read=client.request;let conflicted=false,failed=true;
 client.request=async(path,options={})=>{if(options.method){conflicted=true;client.calls.push({path,...options});throw Object.assign(new Error('Stale'),{status:409});}if(conflicted&&failed&&path.startsWith('/crm/relationships?'))throw new Error('Reload unavailable');return read(path,options);};
 const h=await ready(client);button(h.render(),'End link').props.onClick();change(h,'endDate','2026-12-18');change(h,'reason','Preserved through reload failure');await submit(h,'Change relationship link');await button(h.render(),'Reload links for review').props.onClick();await flush();
 assert.match(html(h.render()),/Reload unavailable/);assert.equal(field(h.render(),'reason').props.value,'Preserved through reload failure');assert.equal(button(h.render(),'Confirm end link').props.disabled,true);failed=false;await button(h.render(),'Retry links').props.onClick();await flush();assert.ok(button(h.render(),'I reviewed the current link'));assert.equal(button(h.render(),'Confirm end link').props.disabled,true);
});

test('permission removal prevents a previously captured create handler from writing',async()=>{
 const client=api(),h=await ready(client);await draft(h);const handler=form(h.render(),'Create relationship link').props.onSubmit;h.props.writable=false;h.render();await handler({preventDefault(){}});assert.equal(client.calls.some(call=>call.method),false);assert.equal(form(h.render(),'Create relationship link'),null);
});

test('a saved rename of the current party is reflected in link names without discarding the draft',async()=>{
 const client=api([link]),h=await ready(client);await draft(h);h.props.party={...person,displayName:'Renamed saved person'};
 const markup=html(h.render());assert.match(markup,/From Renamed saved person to Saved organization/);assert.doesNotMatch(markup,/From Saved person to Saved organization/);assert.equal(field(h.render(),'effectiveFrom').props.value,'2026-12-01');
});
