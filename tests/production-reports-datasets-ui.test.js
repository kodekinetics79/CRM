import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {buildSync} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createSyntheticEvaluationClient} from '../src/production/syntheticEvaluationClient.js';

const root=new URL('../',import.meta.url),flush=()=>new Promise(resolve=>setTimeout(resolve,0)),source=path=>readFileSync(new URL(path,root),'utf8');

// A one-component hook recorder (same shape as tests/production-fundraising-ui.test.js). Effects are collected, not run.
function bundle(path,react=React){
  const result=buildSync({entryPoints:[fileURLToPath(new URL(path,root))],bundle:true,write:false,format:'cjs',platform:'node',external:['react'],loader:{'.css':'empty'},logLevel:'silent'});
  const module={exports:{}};
  new Function('require','module','exports',result.outputFiles[0].text)(id=>{if(id==='react')return react;throw new Error(`Unexpected require ${id}`);},module,module.exports);
  return module.exports;
}
function hookHarness(path){
  let index=0,state=[],effects=[];
  const mock={...React,
    useState(initial){const i=index++;if(!(i in state))state[i]=typeof initial==='function'?initial():initial;return [state[i],value=>{state[i]=typeof value==='function'?value(state[i]):value;}];},
    useRef(initial){const i=index++;return state[i]??=({current:initial});},
    useEffect(fn,deps){index++;effects.push({fn,deps});},
    useMemo(fn){index++;return fn();},
    useCallback(fn){index++;return fn;}
  };
  const exports=bundle(path,mock);
  return {exports,render(props){index=0;effects=[];return exports.default(props);},effects:()=>effects};
}
const find=(node,predicate)=>{
  if(!node||typeof node!=='object')return null;
  if(predicate(node))return node;
  for(const child of React.Children.toArray(node.props?.children)){const match=find(child,predicate);if(match)return match;}
  return null;
};
const findAll=(node,predicate,found=[])=>{
  if(!node||typeof node!=='object')return found;
  if(predicate(node))found.push(node);
  for(const child of React.Children.toArray(node.props?.children))findAll(child,predicate,found);
  return found;
};
const textOf=node=>typeof node==='string'||typeof node==='number'?String(node):React.Children.toArray(node?.props?.children).map(textOf).join('');
const buttonLabelled=(tree,label)=>find(tree,node=>node.type==='button'&&textOf(node).trim()===label);
const named=(tree,name)=>find(tree,node=>node.props?.name===name);

const ID=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const core=(caps={read:true,write:true,export:true})=>({code:'core',name:'Core CRM',state:'enabled',capabilities:caps});
const sales=(caps={read:true,write:true,export:true},state='enabled')=>({code:'sales',name:'Sales',state,capabilities:caps});
const fund=(caps={read:true,write:true,export:true},state='enabled')=>({code:'fundraising',name:'Fundraising',state,capabilities:caps});
const grants=(caps={read:true,write:true,export:true},state='enabled')=>({code:'grants',name:'Grants',state,capabilities:caps});
const off={read:false,write:false,export:false};
const reports=bundle('src/production/ReportsWorkspace.jsx');
const {availableReportDatasets,reportAccessForDataset,reportAccessForModules,REPORT_DATASETS,operatorsForType,buildReportDefinition,formatReportCell,reportColumnLabel}=reports;

// ---------------------------------------------------------------------------------------------------------------
// The UI catalogue must be exactly what the server declares: columns, types and owning pack.
// ---------------------------------------------------------------------------------------------------------------

test('the dataset catalogue mirrors the server field names, types and owning pack exactly',()=>{
  const server=source('server/production/crmReportingService.js'),moduleMap=server.match(/DATASET_MODULE=Object\.freeze\(\{([^}]*)\}\)/)[1];
  const packOf=Object.fromEntries([...moduleMap.matchAll(/(\w+):'(\w+)'/g)].map(match=>[match[1],match[2]]));
  for(const dataset of ['parties','opportunities','gifts','pledges','grants','grant_milestones']){
    const line=server.split('\n').find(text=>new RegExp(`^ ${dataset}:\\{table:`).test(text)),fields=[...line.matchAll(/(\w+):field\('\w+','(\w+)'(?:,true)?\)/g)].map(match=>[match[1],match[2]]);
    assert.ok(fields.length>2,dataset);
    assert.deepEqual(Object.entries(REPORT_DATASETS[dataset].fields).map(([name,field])=>[name,field.type]),fields,`${dataset} fields`);
    assert.equal(REPORT_DATASETS[dataset].pack,packOf[dataset]??'core',`${dataset} pack`);
    for(const column of REPORT_DATASETS[dataset].defaultColumns)assert.ok(column in REPORT_DATASETS[dataset].fields,`${dataset}.${column}`);
    for(const field of Object.values(REPORT_DATASETS[dataset].fields))assert.ok(field.label.length>1);
  }
  assert.deepEqual(Object.keys(REPORT_DATASETS),['parties','opportunities','gifts','pledges','grants','grant_milestones']);
  assert.deepEqual(REPORT_DATASETS.opportunities.defaultColumns,['name','status','amountCents','currency']);
});

test('operators per field type follow the server rules',()=>{
  assert.deepEqual(operatorsForType('text'),['eq','neq','contains']);
  assert.deepEqual(operatorsForType('integer'),['eq','neq','gte','lte']);
  assert.deepEqual(operatorsForType('id'),['eq','neq']);
  assert.deepEqual(operatorsForType('date'),['eq','neq','gte','lte']);
  assert.deepEqual(operatorsForType('unknown'),[]);
});

// ---------------------------------------------------------------------------------------------------------------
// Which datasets a caller may choose, and what each allows.
// ---------------------------------------------------------------------------------------------------------------

test('datasets follow module capabilities: parties with core read, sales and fundraising only when their pack reads',()=>{
  const names=(modules,role='admin')=>availableReportDatasets(modules,role).map(item=>item.dataset);
  assert.deepEqual(names([core()]),['parties']);
  assert.deepEqual(names([core(),sales()]),['parties','opportunities']);
  assert.deepEqual(names([core(),fund()]),['parties','gifts','pledges']);
  assert.deepEqual(names([core(),sales(),fund()]),['parties','opportunities','gifts','pledges']);
  assert.deepEqual(names([core(),fund(off,'disabled')]),['parties'],'a disabled pack hides gifts and pledges entirely');
  assert.deepEqual(names([core(),fund({read:true,write:true,export:true},'disabled')]),['parties'],'state disabled wins over stale capabilities');
  assert.deepEqual(names([core(),sales({read:false,write:false,export:false},'disabled')]),['parties']);
  assert.deepEqual(names([core({read:false,write:false,export:false}),sales(),fund()]),[],'nothing is offered without core read');
  assert.deepEqual(names([]),[]);
  assert.deepEqual(names([core(),fund({read:true,write:false,export:true},'suspended')],'viewer'),['parties','gifts','pledges'],'suspended packs still read');
});

test('the grants datasets match the section 5 field contract and are offered only while the grants pack reads',()=>{
  assert.deepEqual(Object.entries(REPORT_DATASETS.grants.fields).map(([name,field])=>[name,field.type]),[['name','text'],['stage','text'],['currency','text'],['externalRef','text'],['requestedCents','integer'],
    ['awardedCents','integer'],['applicationDeadline','date'],['submittedOn','date'],['decisionDate','date'],['awardPeriodStart','date'],['awardPeriodEnd','date'],['funderPartyId','id'],['createdAt','date']]);
  assert.deepEqual(Object.entries(REPORT_DATASETS.grant_milestones.fields).map(([name,field])=>[name,field.type]),[['name','text'],['kind','text'],['status','text'],['dueDate','date'],['completedOn','date'],
    ['grantId','id'],['ownerIdentityId','id'],['createdAt','date']]);
  assert.equal(REPORT_DATASETS.grant_milestones.fields.completion_reference,undefined,'completion_reference and notes are deliberately not exposed');
  assert.deepEqual([REPORT_DATASETS.grants.pack,REPORT_DATASETS.grant_milestones.pack],['grants','grants']);
  const names=(modules,role='admin')=>availableReportDatasets(modules,role).map(item=>item.dataset);
  assert.deepEqual(names([core(),grants()]),['parties','grants','grant_milestones']);
  assert.deepEqual(names([core(),sales(),fund(),grants()]),['parties','opportunities','gifts','pledges','grants','grant_milestones']);
  assert.deepEqual(names([core(),grants(off,'disabled')]),['parties']);assert.deepEqual(names([core(),grants({read:true,write:true,export:true},'disabled')]),['parties'],'state disabled wins over stale capabilities');
  assert.deepEqual(names([core(),grants({read:true,write:false,export:true},'suspended')],'viewer'),['parties','grants','grant_milestones'],'a suspended pack still reads');
  assert.deepEqual(names([core({read:false,write:false,export:false}),grants()]),[]);
  const suspended=[core(),grants({read:true,write:false,export:true},'suspended')];
  assert.deepEqual(reportAccessForDataset(suspended,'owner','grants'),{dataset:'grants',canImport:true,canSave:false,canExport:true});
  assert.equal(reportAccessForDataset([core(),grants()],'staff','grant_milestones').canExport,false,'staff never exports');
  assert.equal(reportAccessForDataset([core(),grants({read:true,write:true,export:false})],'owner','grants').canExport,false,'grants export needs grants export');
});

test('each dataset reports its own save and export permission; export is owner/admin and needs the dataset pack export',()=>{
  const entry=(modules,role,dataset)=>availableReportDatasets(modules,role).find(item=>item.dataset===dataset);
  const modules=[core(),sales({read:true,write:true,export:false}),fund({read:true,write:false,export:true},'suspended')];
  assert.deepEqual(['dataset','label','canSave','canExport'].map(key=>key in entry(modules,'admin','gifts')),[true,true,true,true]);
  assert.deepEqual([entry(modules,'admin','parties').canExport,entry(modules,'admin','opportunities').canExport,entry(modules,'admin','gifts').canExport],[true,false,true]);
  assert.deepEqual([entry(modules,'admin','opportunities').canSave,entry(modules,'admin','gifts').canSave,entry(modules,'staff','opportunities').canSave,entry(modules,'viewer','opportunities').canSave],[true,false,true,false]);
  for(const dataset of ['parties','opportunities','gifts','pledges'])assert.equal(entry([core(),sales(),fund()],'staff',dataset).canExport,false,`staff never exports ${dataset}`);
  assert.equal(entry([core(),fund({read:true,write:true,export:false})],'owner','pledges').canExport,false,'pledges export needs fundraising export');
  assert.equal(entry([core({read:true,write:true,export:false}),fund()],'owner','gifts').canExport,false,'export also needs core export');
  assert.deepEqual(reportAccessForDataset([core(),fund()],'owner','gifts'),{dataset:'gifts',canImport:true,canSave:true,canExport:true});
  assert.deepEqual(reportAccessForDataset([core(),fund({read:true,write:false,export:false})],'owner','pledges'),{dataset:'pledges',canImport:true,canSave:false,canExport:false});
});

test('reportAccessForModules keeps choosing the same default dataset and permissions as before',()=>{
  assert.deepEqual(reportAccessForModules([core(),sales({read:true,write:false,export:true},'suspended')],'admin'),{dataset:'opportunities',canImport:true,canSave:false,canExport:true});
  assert.deepEqual(reportAccessForModules([core(),fund()],'admin'),{dataset:'parties',canImport:true,canSave:true,canExport:true},'fundraising never changes the default');
  assert.deepEqual(reportAccessForModules([core({read:true,write:true,export:true})],'staff'),{dataset:'parties',canImport:false,canSave:true,canExport:false});
});

// ---------------------------------------------------------------------------------------------------------------
// Building the definition the server will accept.
// ---------------------------------------------------------------------------------------------------------------

const giftFilters=[
  {field:'amountCents',operator:'gte',value:'5000'},{field:'status',operator:'eq',value:'posted'},{field:'partyId',operator:'neq',value:ID(7)},{field:'giftDate',operator:'lte',value:'2026-12-31'},{field:'externalRef',operator:'contains',value:'CHK'}
];

test('a definition carries typed filter values and omits the filters key when there are none',()=>{
  const built=buildReportDefinition({dataset:'gifts',columns:['giftDate','amountCents','currency'],filters:giftFilters});
  assert.equal(built.ok,true);
  assert.deepEqual(built.definition,{dataset:'gifts',columns:['giftDate','amountCents','currency'],filters:[
    {field:'amountCents',operator:'gte',value:5000},{field:'status',operator:'eq',value:'posted'},{field:'partyId',operator:'neq',value:ID(7)},{field:'giftDate',operator:'lte',value:'2026-12-31'},{field:'externalRef',operator:'contains',value:'CHK'}]});
  assert.deepEqual(buildReportDefinition({dataset:'parties',columns:['displayName','status'],filters:[]}).definition,{dataset:'parties',columns:['displayName','status']});
});

test('definitions the server would refuse are refused before any request, with a message per problem',()=>{
  const bad=(dataset,columns,filters)=>buildReportDefinition({dataset,columns,filters});
  const filterError=(field,operator,value,dataset='gifts')=>bad(dataset,['status'],[{field,operator,value}]).errors.filters?.[0];
  assert.match(filterError('amountCents','eq','12.5'),/whole number/i);assert.match(filterError('amountCents','eq','abc'),/whole number/i);
  assert.match(filterError('amountCents','eq','9007199254740993'),/whole number/i);
  assert.match(filterError('amountCents','contains','5'),/operator/i);assert.match(filterError('partyId','gte',ID(1)),/operator/i);assert.match(filterError('status','gte','x'),/operator/i);
  assert.match(filterError('partyId','eq','not-a-uuid'),/identifier/i);assert.match(filterError('giftDate','eq','2026-02-30'),/date/i);assert.match(filterError('giftDate','eq','11/02/2026'),/date/i);
  assert.match(filterError('status','eq','   '),/value/i);assert.match(filterError('status','eq','x'.repeat(501)),/500/);
  assert.match(filterError('nope','eq','x'),/column/i);assert.match(filterError('amountCents','eq','5','parties'),/column/i);
  assert.match(bad('gifts',[],[]).errors.columns,/at least one/i);assert.match(bad('gifts',['nope'],[]).errors.columns,/unknown/i);
  assert.match(bad('nope',['status'],[]).errors.form,/dataset/i);
  assert.match(bad('gifts',['status'],Array.from({length:11},()=>({field:'status',operator:'eq',value:'a'}))).errors.form,/10 filters/);
  assert.equal(bad('gifts',['status'],[{field:'amountCents',operator:'eq',value:'-5'}]).ok,true,'negative whole numbers are valid integers for the server');
  assert.equal(bad('gifts',['status'],[{field:'amountCents',operator:'eq',value:'abc'}]).ok,false);
});

// ---------------------------------------------------------------------------------------------------------------
// Cells and money.
// ---------------------------------------------------------------------------------------------------------------

test('money columns format in the row currency when the currency column is selected, otherwise stay plain integers',()=>{
  const gifts=REPORT_DATASETS.gifts;
  assert.equal(formatReportCell(gifts,'amountCents',{amountCents:12500,currency:'USD'},{columns:['amountCents','currency'],locale:'en-US'}),'$125.00');
  assert.equal(formatReportCell(gifts,'amountCents',{amountCents:12500,currency:'EUR'},{columns:['amountCents','currency'],locale:'en-US'}),'€125.00');
  assert.equal(formatReportCell(gifts,'amountCents',{amountCents:12500,currency:'USD'},{columns:['amountCents'],locale:'en-US'}),'12500','no currency column means no guessing');
  assert.equal(formatReportCell(gifts,'amountCents',{amountCents:12500,currency:null},{columns:['amountCents','currency'],locale:'en-US'}),'12500');
  assert.equal(formatReportCell(gifts,'amountCents',{amountCents:null,currency:'USD'},{columns:['amountCents','currency'],locale:'en-US'}),'—');
  assert.equal(formatReportCell(gifts,'currency',{currency:'USD'},{columns:['currency'],locale:'en-US'}),'USD');
  assert.equal(formatReportCell(REPORT_DATASETS.pledges,'installments',{installments:12},{columns:['installments']}),'12','non-money integers are not money');
  assert.equal(formatReportCell(gifts,'giftDate',{giftDate:'2026-11-02'},{columns:['giftDate']}),'2026-11-02');
  assert.equal(formatReportCell(gifts,'externalRef',{externalRef:null},{columns:['externalRef']}),'—');
  assert.equal(reportColumnLabel(gifts,'amountCents',['amountCents','currency']),'Amount');
  assert.equal(reportColumnLabel(gifts,'amountCents',['amountCents']),'Amount (cents)');
  assert.equal(reportColumnLabel(gifts,'giftDate',['amountCents']),'Gift date');
});

// ---------------------------------------------------------------------------------------------------------------
// The workspace.
// ---------------------------------------------------------------------------------------------------------------

const clientFor=(routes={})=>{
  const calls=[];
  return {calls,request:async(path,options={})=>{
    calls.push({path,method:options.method||'GET',body:options.body,response:options.response,signal:options.signal});
    const key=`${options.method||'GET'} ${path.split('?')[0]}`,handler=routes[key]??routes[path.split('?')[0]];
    if(handler===undefined)return {};
    const value=typeof handler==='function'?handler(path,options):handler;
    if(value instanceof Error)throw value;
    return value;
  }};
}
const all=[core(),sales(),fund()],props=(client,extra={})=>({client,modules:all,role:'admin',locale:'en-US',...extra});
const query=path=>Object.fromEntries(new URLSearchParams(path.split('?')[1]||''));
const runEffects=async h=>{for(const effect of h.effects())effect.fn();await flush();};
const choose=(tree,dataset)=>named(tree,'dataset').props.onChange({target:{name:'dataset',value:dataset}});
const optionsOf=tree=>findAll(named(tree,'dataset'),node=>node.type==='option').map(node=>node.props.value);

test('the dataset chooser lists exactly the allowed datasets, defaulting to the existing choice',()=>{
  const h=hookHarness('src/production/ReportsWorkspace.jsx');
  let tree=h.render(props(clientFor(),{initialDashboard:{total:3}}));
  assert.deepEqual(optionsOf(tree),['parties','opportunities','gifts','pledges']);assert.equal(named(tree,'dataset').props.value,'opportunities');
  assert.match(textOf(tree),/Pipeline pulse/);
  tree=hookHarness('src/production/ReportsWorkspace.jsx').render(props(clientFor(),{modules:[core(),fund()],initialDashboard:{total:3}}));
  assert.equal(named(tree,'dataset').props.value,'parties');assert.deepEqual(optionsOf(tree),['parties','gifts','pledges']);
  const pack=hookHarness('src/production/ReportsWorkspace.jsx').render(props(clientFor(),{modules:[core(),sales(),fund(off,'disabled')],initialDashboard:{total:3}}));
  assert.deepEqual(optionsOf(pack),['parties','opportunities']);assert.doesNotMatch(renderToStaticMarkup(pack),/Gifts|Pledges|fundraising/i);
  const coreOnly=hookHarness('src/production/ReportsWorkspace.jsx').render(props(clientFor(),{modules:[core()],initialDashboard:{total:3}}));
  assert.equal(named(coreOnly,'dataset'),null,'a single dataset needs no chooser');assert.match(textOf(coreOnly),/Relationship pulse/);
  assert.match(renderToStaticMarkup(React.createElement(hookHarness('src/production/ReportsWorkspace.jsx').exports.default,props(clientFor(),{initialDashboard:{total:3}}))),/<label[^>]*>Dataset/);
});

test('choosing gifts loads that dataset dashboard, resets columns and offers only gift columns and filters',async()=>{
  const client=clientFor({'GET /crm/dashboard':path=>({dashboard:{dataset:query(path).dataset,total:query(path).dataset==='gifts'?42:7}})}),h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{initialDashboard:{total:7}});
  let tree=h.render(p);await runEffects(h);assert.equal(client.calls.filter(call=>call.path.startsWith('/crm/dashboard')).length,0,'a seeded dashboard is not requested again');
  choose(tree,'gifts');tree=h.render(p);await runEffects(h);tree=h.render(p);
  assert.equal(query(client.calls.at(-1).path).dataset,'gifts');assert.match(textOf(tree),/Giving pulse/);assert.match(textOf(tree),/42/);
  const columns=findAll(tree,node=>node.props?.name?.startsWith?.('column-')).map(node=>node.props.name.slice(7));
  assert.deepEqual(columns,Object.keys(REPORT_DATASETS.gifts.fields));
  assert.deepEqual(columns.filter(name=>named(tree,`column-${name}`).props.checked).sort(),[...REPORT_DATASETS.gifts.defaultColumns].sort());
  buttonLabelled(tree,'Add filter').props.onClick();tree=h.render(p);
  assert.deepEqual(findAll(named(tree,'filterField-0'),node=>node.type==='option').map(node=>node.props.value),Object.keys(REPORT_DATASETS.gifts.fields));
  choose(tree,'pledges');tree=h.render(p);assert.equal(named(tree,'filterField-0'),null,'switching dataset clears filters that no longer apply');
  assert.match(textOf(tree),/Pledge pulse/);
});

test('the dashboard of a switched dataset says it is loading, then unavailable on failure, never a stale or zero total',async()=>{
  const client=clientFor({'GET /crm/dashboard':()=>Object.assign(new Error('offline'),{status:500})}),h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{initialDashboard:{total:7}});
  let tree=h.render(p);choose(tree,'gifts');tree=h.render(p);assert.match(textOf(tree),/Calculating the dashboard/);assert.doesNotMatch(textOf(tree),/\b7\b/);
  await runEffects(h);tree=h.render(p);assert.match(textOf(tree),/Dashboard unavailable/);assert.match(textOf(find(tree,node=>node.props?.role==='alert')),/offline/);
});

test('a column picker cannot be emptied and each filter row only offers the operators its field type allows',()=>{
  const h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(clientFor(),{initialDashboard:{total:1}});
  let tree=h.render(p);choose(tree,'gifts');tree=h.render(p);
  for(const name of REPORT_DATASETS.gifts.defaultColumns.slice(1))named(tree,`column-${name}`).props.onChange({target:{checked:false}}),tree=h.render(p);
  named(tree,`column-${REPORT_DATASETS.gifts.defaultColumns[0]}`).props.onChange({target:{checked:false}});tree=h.render(p);
  assert.equal(named(tree,`column-${REPORT_DATASETS.gifts.defaultColumns[0]}`).props.checked,true,'the last column stays selected');
  buttonLabelled(tree,'Add filter').props.onClick();tree=h.render(p);
  const ops=()=>findAll(named(tree,'filterOperator-0'),node=>node.type==='option').map(node=>node.props.value);
  assert.deepEqual(ops(),['eq','neq','contains']);
  named(tree,'filterField-0').props.onChange({target:{value:'amountCents'}});tree=h.render(p);assert.deepEqual(ops(),['eq','neq','gte','lte']);
  named(tree,'filterValue-0').props.onChange({target:{value:'5000'}});tree=h.render(p);
  named(tree,'filterField-0').props.onChange({target:{value:'partyId'}});tree=h.render(p);assert.deepEqual(ops(),['eq','neq']);assert.equal(named(tree,'filterValue-0').props.value,'','changing the field clears the typed value');
  named(tree,'filterField-0').props.onChange({target:{value:'giftDate'}});tree=h.render(p);assert.equal(named(tree,'filterValue-0').props.type,'date');
  for(let count=1;count<10;count++){buttonLabelled(tree,'Add filter')?.props.onClick();tree=h.render(p);}
  assert.equal(findAll(tree,node=>node.props?.name?.startsWith?.('filterField-')).length,10);assert.equal(buttonLabelled(tree,'Add filter').props.disabled,true,'the server allows 10 filters');
  buttonLabelled(tree,'Remove filter 1').props.onClick();tree=h.render(p);assert.equal(findAll(tree,node=>node.props?.name?.startsWith?.('filterField-')).length,9);
});

test('the preview posts the typed definition, formats money in the row currency and labels columns',async()=>{
  const rows=[{giftDate:'2026-11-02',amountCents:12500,currency:'USD',status:'posted'},{giftDate:'2026-11-01',amountCents:5,currency:'EUR',status:'posted'}];
  const client=clientFor({'POST /crm/reports/execute':{dataset:'gifts',rows,truncated:false}}),h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{initialDashboard:{total:1}});
  let tree=h.render(p);choose(tree,'gifts');tree=h.render(p);
  buttonLabelled(tree,'Add filter').props.onClick();tree=h.render(p);
  named(tree,'filterField-0').props.onChange({target:{value:'amountCents'}});tree=h.render(p);named(tree,'filterOperator-0').props.onChange({target:{value:'gte'}});tree=h.render(p);
  named(tree,'filterValue-0').props.onChange({target:{value:'1'}});tree=h.render(p);
  const columns=['giftDate','amountCents','currency','status'];
  for(const name of Object.keys(REPORT_DATASETS.gifts.fields))if(named(tree,`column-${name}`).props.checked!==columns.includes(name)){named(tree,`column-${name}`).props.onChange({target:{checked:columns.includes(name)}});tree=h.render(p);}
  assert.equal(find(tree,node=>node.type==='table'),null,'no table before a preview is run');
  await find(tree,node=>node.type==='form'&&node.props['aria-label']==='Report definition').props.onSubmit({preventDefault(){}});await flush();tree=h.render(p);
  const call=client.calls.find(item=>item.path==='/crm/reports/execute');
  assert.equal(call.method,'POST');assert.deepEqual(call.body,{definition:{dataset:'gifts',columns,filters:[{field:'amountCents',operator:'gte',value:1}]}});
  const text=textOf(find(tree,node=>node.type==='table'));
  assert.match(text,/\$125\.00/);assert.match(text,/€0\.05/);assert.match(text,/Amount/);assert.doesNotMatch(text,/12500/);
  assert.deepEqual(findAll(tree,node=>node.type==='th'&&node.props.scope==='col').map(textOf),['Gift date','Amount','Currency','Status']);
  assert.ok(find(tree,node=>node.type==='caption'));assert.doesNotMatch(textOf(tree),/more rows exist/i);
});

test('without the currency column, money stays a plain integer and the header says cents; truncation is stated',async()=>{
  const client=clientFor({'POST /crm/reports/execute':{dataset:'pledges',rows:[{name:'Capital pledge',amountCents:120000}],truncated:true}}),h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{initialDashboard:{total:1}});
  let tree=h.render(p);choose(tree,'pledges');tree=h.render(p);
  for(const name of Object.keys(REPORT_DATASETS.pledges.fields)){const wanted=['name','amountCents'].includes(name);if(named(tree,`column-${name}`).props.checked!==wanted){named(tree,`column-${name}`).props.onChange({target:{checked:wanted}});tree=h.render(p);}}
  await find(tree,node=>node.type==='form'&&node.props['aria-label']==='Report definition').props.onSubmit({preventDefault(){}});await flush();tree=h.render(p);
  const text=textOf(find(tree,node=>node.type==='table'));assert.match(text,/120000/);assert.match(text,/Amount \(cents\)/);assert.doesNotMatch(text,/\$/);
  assert.match(textOf(tree),/more rows exist/i);
});

test('an invalid filter is refused with a field-level message and nothing is sent; a failed preview is announced and retryable',async()=>{
  let attempts=0;
  const client=clientFor({'POST /crm/reports/execute':()=>++attempts===1?Object.assign(new Error('Report filter is invalid.'),{status:400}):{dataset:'gifts',rows:[],truncated:false}}),h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{initialDashboard:{total:1}});
  let tree=h.render(p);choose(tree,'gifts');tree=h.render(p);buttonLabelled(tree,'Add filter').props.onClick();tree=h.render(p);
  named(tree,'filterField-0').props.onChange({target:{value:'amountCents'}});tree=h.render(p);named(tree,'filterValue-0').props.onChange({target:{value:'12.5'}});tree=h.render(p);
  const submit=()=>find(tree,node=>node.type==='form'&&node.props['aria-label']==='Report definition').props.onSubmit({preventDefault(){}});
  await submit();await flush();tree=h.render(p);
  assert.equal(client.calls.some(call=>call.path==='/crm/reports/execute'),false);
  assert.match(textOf(find(tree,node=>node.props?.id==='report-filter-0-error')),/whole number/i);assert.equal(named(tree,'filterValue-0').props['aria-invalid'],'true');
  named(tree,'filterValue-0').props.onChange({target:{value:'1250'}});tree=h.render(p);
  await submit();await flush();tree=h.render(p);assert.match(textOf(find(tree,node=>node.props?.role==='alert')),/Report filter is invalid\./);
  await submit();await flush();tree=h.render(p);assert.equal(find(tree,node=>node.props?.role==='alert'),null);assert.match(textOf(tree),/No rows match/i);
});

test('a preview becomes stale the moment the definition changes and asks to be run again',async()=>{
  const client=clientFor({'POST /crm/reports/execute':{dataset:'gifts',rows:[{status:'posted'}],truncated:false}}),h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{initialDashboard:{total:1}});
  let tree=h.render(p);choose(tree,'gifts');tree=h.render(p);
  await find(tree,node=>node.type==='form'&&node.props['aria-label']==='Report definition').props.onSubmit({preventDefault(){}});await flush();tree=h.render(p);
  assert.ok(find(tree,node=>node.type==='table'));
  named(tree,'column-giftType').props.onChange({target:{checked:true}});tree=h.render(p);
  assert.equal(find(tree,node=>node.type==='table'),null);assert.match(textOf(tree),/Run the preview again/i);
  choose(tree,'parties');tree=h.render(p);assert.doesNotMatch(textOf(tree),/Run the preview again/i);
});

test('export and save use the selected dataset, its columns and its filters, and follow that dataset permissions',async()=>{
  const client=clientFor({'POST /crm/exports':'giftDate\r\n2026-11-02\r\n','POST /crm/reports':{report:{reportId:ID(9)}}}),h=hookHarness('src/production/ReportsWorkspace.jsx');
  globalThis.URL.createObjectURL??=()=>'blob:x';globalThis.URL.revokeObjectURL??=()=>{};
  const p=props(client,{modules:[core(),sales({read:true,write:true,export:false}),fund({read:true,write:false,export:true},'suspended')],initialDashboard:{total:1}});
  let tree=h.render(p);
  assert.equal(buttonLabelled(tree,'Export complete CSV').props.disabled,true,'opportunities: sales export is off');assert.equal(buttonLabelled(tree,'Save report').props.disabled,false);
  choose(tree,'gifts');tree=h.render(p);
  assert.equal(buttonLabelled(tree,'Export complete CSV').props.disabled,false,'gifts: fundraising export is on, even while suspended');assert.equal(buttonLabelled(tree,'Save report').props.disabled,true,'a suspended pack cannot write');
  buttonLabelled(tree,'Add filter').props.onClick();tree=h.render(p);named(tree,'filterField-0').props.onChange({target:{value:'status'}});tree=h.render(p);named(tree,'filterValue-0').props.onChange({target:{value:'posted'}});tree=h.render(p);
  globalThis.document??={createElement:()=>({click(){}})};
  await buttonLabelled(tree,'Export complete CSV').props.onClick();await flush();
  const exported=client.calls.find(call=>call.path==='/crm/exports');
  assert.deepEqual(exported.body,{definition:{dataset:'gifts',columns:REPORT_DATASETS.gifts.defaultColumns,filters:[{field:'status',operator:'eq',value:'posted'}]}});assert.equal(exported.response,'text');
  const staff=hookHarness('src/production/ReportsWorkspace.jsx'),sp=props(client,{role:'staff',modules:[core(),fund()],initialDashboard:{total:1}});
  let staffTree=staff.render(sp);choose(staffTree,'gifts');staffTree=staff.render(sp);
  assert.equal(buttonLabelled(staffTree,'Export complete CSV').props.disabled,true,'staff never export');
  named(staffTree,'reportName').props.onChange({target:{value:'Large gifts'}});staffTree=staff.render(sp);
  await find(staffTree,node=>node.type==='form'&&node.props['aria-label']==='Save report definition').props.onSubmit({preventDefault(){}});await flush();
  assert.deepEqual(client.calls.find(call=>call.path==='/crm/reports').body,{name:'Large gifts',definition:{dataset:'gifts',columns:REPORT_DATASETS.gifts.defaultColumns}});
});

test('the report builder form is labelled, its fields have visible labels and nothing is injected as raw html',()=>{
  const {default:Workspace}=bundle('src/production/ReportsWorkspace.jsx'),markup=renderToStaticMarkup(React.createElement(Workspace,props(clientFor(),{initialDashboard:{total:2}})));
  assert.match(markup,/aria-label="Report definition"/);assert.match(markup,/<legend>Columns<\/legend>/);assert.match(markup,/<label[^>]*for="report-dataset"[^>]*>Dataset/);
  assert.match(markup,/<select[^>]*id="report-dataset"/);assert.doesNotMatch(markup,/dangerouslySetInnerHTML/);
  const css=source('src/production/production.css');assert.match(css,/Report builder datasets/);
  assert.doesNotMatch(source('src/production/ReportsWorkspace.jsx'),/fetch\(|localStorage|sessionStorage|dangerouslySetInnerHTML/);
});

// ---------------------------------------------------------------------------------------------------------------
// Synthetic evaluation answers the same questions offline and truthfully.
// ---------------------------------------------------------------------------------------------------------------

test('synthetic dashboards and previews answer gifts and pledges from the synthetic fundraising data, not opportunities',async()=>{
  const client=createSyntheticEvaluationClient(),year='2000-01-01',far='2099-12-31';
  const total=async dataset=>(await client.request(`/crm/dashboard?dataset=${dataset}&from=${year}&to=${far}`)).dashboard.total;
  const gifts=(await client.request('/fundraising/gifts?limit=100')).gifts,pledges=(await client.request('/fundraising/pledges?limit=100')).pledges,opportunities=(await client.request('/crm/opportunities?limit=100')).opportunities;
  assert.equal(await total('gifts'),gifts.length);assert.equal(await total('pledges'),pledges.length);assert.equal(await total('opportunities'),opportunities.length);
  assert.ok(gifts.length>0&&pledges.length>0&&gifts.length!==opportunities.length,'the totals must not just echo opportunities');
  assert.equal(await client.request(`/crm/dashboard?dataset=gifts&from=2000-01-01&to=2000-01-02`).then(result=>result.dashboard.total),0,'the dashboard honours its date range');
  const full=await client.request('/crm/reports/execute',{method:'POST',body:{definition:{dataset:'gifts',columns:['giftDate','amountCents','currency']}}});
  assert.equal(full.dataset,'gifts');assert.equal(full.rows.length,gifts.length);assert.deepEqual(Object.keys(full.rows[0]),['giftDate','amountCents','currency']);
  assert.deepEqual(full.rows.map(row=>row.amountCents).sort(),gifts.map(item=>item.amountCents).sort());
  const biggest=Math.max(...gifts.map(item=>item.amountCents)),filtered=await client.request('/crm/reports/execute',{method:'POST',body:{definition:{dataset:'gifts',columns:['amountCents'],filters:[{field:'amountCents',operator:'gte',value:biggest}]}}});
  assert.ok(filtered.rows.length>=1&&filtered.rows.every(row=>row.amountCents>=biggest));
  const donor=gifts[0].partyId,byDonor=await client.request('/crm/reports/execute',{method:'POST',body:{definition:{dataset:'gifts',columns:['partyId'],filters:[{field:'partyId',operator:'eq',value:donor}]}}});
  assert.deepEqual([...new Set(byDonor.rows.map(row=>row.partyId))],[donor]);
  const people=await client.request('/crm/reports/execute',{method:'POST',body:{definition:{dataset:'parties',columns:['displayName'],filters:[{field:'displayName',operator:'contains',value:'atlas'}]}}});
  assert.deepEqual(people.rows.map(row=>row.displayName),['Atlas Workshop (Synthetic)']);
});

test('saved reports load from the API, reopen their exact definition and distinguish failed reads',async()=>{
  const definition={dataset:'parties',columns:['displayName'],filters:[{field:'status',operator:'eq',value:'active'}]};
  let unavailable=true;
  const client=clientFor({'GET /crm/reports':()=>unavailable?new Error('Saved reports unavailable'):({reports:[{reportId:ID(99),name:'Saved relationships',definition}],hasMore:false})});
  const h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{modules:[core()],initialDashboard:{total:1}});
  h.render(p);await runEffects(h);let tree=h.render(p);
  assert.match(textOf(tree),/Saved reports unavailable/);
  assert.doesNotMatch(textOf(tree),/No saved reports yet/);
  unavailable=false;await buttonLabelled(tree,'Retry saved reports').props.onClick();tree=h.render(p);
  const open=buttonLabelled(tree,'Saved relationships');assert.ok(open,'Saved report must be reopenable');open.props.onClick();tree=h.render(p);
  assert.equal(named(tree,'column-status').props.checked,false);
  assert.equal(named(tree,'filterField-0').props.value,'status');assert.equal(named(tree,'filterValue-0').props.value,'active');
  assert.equal(named(tree,'reportName').props.value,'Saved relationships');
});

test('invalid import preview exposes row errors, retains the source and cannot commit',async()=>{
  const csv='external_key,display_name,first_name,last_name\r\nkey,,Ada,Example\r\n';
  const client=clientFor({'POST /crm/imports/preview':{batch:{batchId:ID(90),version:1,invalidCount:1,validCount:0,errors:[{rowNumber:2,field:'display_name',code:'REQUIRED'}]}}});
  const h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{modules:[core()],initialDashboard:{total:1}});
  let tree=h.render(p);await find(tree,node=>node.type==='input'&&node.props.type==='file').props.onChange({target:{files:[{name:'invalid.csv',text:async()=>csv}]}});tree=h.render(p);
  await buttonLabelled(tree,'Preview file').props.onClick();tree=h.render(p);
  assert.equal(buttonLabelled(tree,'Commit import').props.disabled,true);
  assert.match(textOf(tree),/Row 2: display_name — REQUIRED/);assert.match(textOf(tree),/invalid.csv/);
  await buttonLabelled(tree,'Commit import').props.onClick();
  assert.equal(client.calls.some(call=>call.path.endsWith('/commit')),false);
  await buttonLabelled(tree,'Preview file').props.onClick();assert.equal(client.calls.at(-1).body,csv);
});

test('import commit announces confirmed counts, clears the source and refreshes dashboard only after success',async()=>{
  const csv='external_key,display_name,first_name,last_name\r\nkey,Ada Example,Ada,Example\r\n';
  let refused=true;
  const client=clientFor({'POST /crm/imports/preview':{batch:{batchId:ID(90),version:1,invalidCount:0,insertedCount:1}},
    [`POST /crm/imports/${ID(90)}/commit`]:()=>refused?new Error('Commit unavailable'):({batch:{status:'committed',insertedCount:1,updatedCount:0,unchangedCount:0}}),
    'GET /crm/dashboard':{dashboard:{dataset:'parties',total:2}}});
  const h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{modules:[core()],initialDashboard:{total:1}});
  let tree=h.render(p);await find(tree,node=>node.type==='input'&&node.props.type==='file').props.onChange({target:{files:[{name:'people.csv',text:async()=>csv}]}});tree=h.render(p);
  await buttonLabelled(tree,'Preview file').props.onClick();tree=h.render(p);await buttonLabelled(tree,'Commit import').props.onClick();tree=h.render(p);
  assert.match(textOf(tree),/Commit unavailable/);assert.match(textOf(tree),/people.csv/);assert.doesNotMatch(textOf(tree),/Import committed/);
  refused=false;await buttonLabelled(tree,'Commit import').props.onClick();await flush();tree=h.render(p);
  assert.match(textOf(tree),/Import committed: 1 new, 0 updated, 0 unchanged/);assert.doesNotMatch(textOf(tree),/Commit unavailable|people.csv/);
  assert.equal(buttonLabelled(tree,'Commit import').props.disabled,true);assert.equal(buttonLabelled(tree,'Preview file').props.disabled,true);
  assert.ok(client.calls.some(call=>call.path.startsWith('/crm/dashboard')));
});

test('reopening a persisted custom-sort report preserves sort on execution, export and save',async()=>{
  const definition={dataset:'parties',columns:['displayName','status'],filters:[],sort:{field:'displayName',direction:'desc'}};
  const client=clientFor({'GET /crm/reports':{reports:[{reportId:ID(98),name:'Descending relationships',definition}]},'POST /crm/reports/execute':{rows:[]},'POST /crm/exports':'displayName,status\r\n','POST /crm/reports':{report:{reportId:ID(97)}}});
  const h=hookHarness('src/production/ReportsWorkspace.jsx'),p=props(client,{modules:[core()],initialDashboard:{total:1}});
  h.render(p);await runEffects(h);let tree=h.render(p);buttonLabelled(tree,'Descending relationships').props.onClick();tree=h.render(p);
  await find(tree,node=>node.type==='form'&&node.props['aria-label']==='Report definition').props.onSubmit({preventDefault(){}});
  assert.deepEqual(client.calls.find(call=>call.path==='/crm/reports/execute').body.definition.sort,definition.sort);
  await buttonLabelled(tree,'Export complete CSV').props.onClick();
  assert.deepEqual(client.calls.find(call=>call.path==='/crm/exports').body.definition.sort,definition.sort);
  await find(tree,node=>node.type==='form'&&node.props['aria-label']==='Save report definition').props.onSubmit({preventDefault(){}});
  assert.deepEqual(client.calls.find(call=>call.path==='/crm/reports'&&call.method==='POST').body.definition.sort,definition.sort);
});
