import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createCrmRepository} from '../server/production/crmService.js';
import {PERSISTENCE_CODES} from '../server/persistence/index.js';

const now='2026-11-11T22:00:00.000Z';
const clock=()=>new Date(now);
const tenantId=randomUUID(),actor=randomUUID(),partyId=randomUUID(),otherPartyId=randomUUID();

function scriptedPool(responder){
  const calls=[];
  const session={async query(sql,values=[]){
    const text=String(sql).trim();
    calls.push({sql:text,values});
    if(['BEGIN','COMMIT','ROLLBACK'].includes(text))return {rows:[],rowCount:0};
    if(text.includes('/*subject:register*/'))return {rows:[{}],rowCount:1};
    const response=responder(text,values,calls);
    if(!response)throw new Error(`Unexpected query: ${text}`);
    return response;
  }};
  return {calls,pool:{
    async withTenantSession(tenant,fn){assert.equal(tenant,tenantId);return fn(session);},
    async withTransaction(tenant,fn){
      assert.equal(tenant,tenantId);
      await session.query('BEGIN');
      try{const result=await fn(session);await session.query('COMMIT');return result;}
      catch(error){await session.query('ROLLBACK');throw error;}
    }
  }};
}

const partyRow=(partyType='person')=>({tenant_id:tenantId,party_id:partyId,party_type:partyType,display_name:'Ada',status:'active',version:1,created_at:now,updated_at:now});
const contactRow={tenant_id:tenantId,contact_id:randomUUID(),party_id:partyId,type:'email',normalized_value:'a@b.invalid',display_value:'a@b.invalid',status:'active',is_primary:true,verified_at:null,version:1,created_at:now,updated_at:now};
const relationshipRow={tenant_id:tenantId,relationship_id:randomUUID(),from_party_id:partyId,to_party_id:otherPartyId,type:'other',status:'active',effective_from:'2026-01-02',effective_to:null,version:1,created_at:now,updated_at:now};
const fixture=({active=true}={})=>scriptedPool(sql=>{
  if(sql.includes('/*membership:active*/'))return {rows:[{active}],rowCount:1};
  if(sql.includes('/*party:insert*/'))return {rows:[partyRow(sql.includes("'organization'")?'organization':'person')],rowCount:1};
  if(sql.includes('/*person:insert*/'))return {rows:[{first_name:'Ada',last_name:'Lovelace'}],rowCount:1};
  if(sql.includes('/*organization:insert*/'))return {rows:[{legal_name:'Ada LLC'}],rowCount:1};
  if(sql.includes('/*party:update*/'))return {rows:[partyRow()],rowCount:1};
  if(sql.includes('/*contact:insert*/'))return {rows:[contactRow],rowCount:1};
  if(sql.includes('/*relationship:insert*/'))return {rows:[relationshipRow],rowCount:1};
  return {rows:[],rowCount:1};
});

const writes={
  createPerson:(r,a)=>r.createPerson({tenantId,partyId,displayName:'Ada',firstName:'Ada',lastName:'Lovelace',actorIdentityId:a}),
  createOrganization:(r,a)=>r.createOrganization({tenantId,partyId,displayName:'Ada',legalName:'Ada LLC',actorIdentityId:a}),
  updateParty:(r,a)=>r.updateParty({tenantId,partyId,displayName:'Ada B',expectedVersion:1,actorIdentityId:a}),
  createContact:(r,a)=>r.createContact({tenantId,partyId,type:'email',value:'a@b.invalid',actorIdentityId:a}),
  createRelationship:(r,a)=>r.createRelationship({tenantId,fromPartyId:partyId,toPartyId:otherPartyId,type:'other',effectiveFrom:'2026-01-02',actorIdentityId:a})
};

test('every party write requires an active membership for the actor before any write or history row',async()=>{
  for(const [name,write] of Object.entries(writes)){
    const f=fixture({active:false});
    await assert.rejects(()=>write(createCrmRepository({tenantPool:f.pool,clock}),actor),error=>{
      assert.equal(error.code,PERSISTENCE_CODES.ISOLATION,name);
      assert.match(error.message,/active tenant membership/i,name);
      return true;
    });
    assert.equal(f.calls.some(call=>/INSERT INTO|\/\*party:update\*\//.test(call.sql)),false,name);
    assert.equal(f.calls.at(-1).sql,'ROLLBACK',name);
  }
});

test('every party write rejects a missing or malformed actor before any SQL',async()=>{
  for(const [name,write] of Object.entries(writes))for(const bad of [undefined,null,'not-a-uuid']){
    const f=fixture();
    await assert.rejects(()=>write(createCrmRepository({tenantPool:f.pool,clock}),bad),error=>error.code===PERSISTENCE_CODES.INVALID,name);
    assert.equal(f.calls.length,0,name);
  }
});

test('party writes check the actor membership first and attribute the history event to that actor',async()=>{
  for(const [name,write] of Object.entries(writes)){
    const f=fixture();
    await write(createCrmRepository({tenantPool:f.pool,clock}),actor);
    const membership=f.calls.findIndex(call=>call.sql.includes('/*membership:active*/'));
    const firstWrite=f.calls.findIndex(call=>/INSERT INTO|\/\*party:update\*\//.test(call.sql));
    assert.ok(membership>0&&membership<firstWrite,`${name} membership precedes writes`);
    assert.deepEqual(f.calls[membership].values,[tenantId,actor],name);
    assert.equal(f.calls.find(call=>call.sql.includes('/*party-event:insert*/')).values[5],actor,name);
  }
});

test('listRelationships honors direction and partyId with a null-safe guard',async()=>{
  const guard=/\(\$2::uuid IS NULL OR \(from_party_id=\$2 AND \$3::text IN \('from','both'\)\) OR \(to_party_id=\$2 AND \$3::text IN \('to','both'\)\)\)/;
  for(const [direction,party] of [['both',partyId],['from',partyId],['to',partyId],['both',null]]){
    const f=scriptedPool(()=>({rows:[relationshipRow],rowCount:1}));
    const rows=await createCrmRepository({tenantPool:f.pool,clock}).listRelationships(tenantId,{partyId:party,direction,limit:25});
    assert.equal(rows.length,1);
    const call=f.calls.find(item=>item.sql.includes('/*relationship:list*/'));
    assert.match(call.sql,guard,direction);
    assert.deepEqual(call.values,[tenantId,party,direction,25,0],direction);
  }
  const f=scriptedPool(()=>({rows:[],rowCount:0}));
  await assert.rejects(()=>createCrmRepository({tenantPool:f.pool,clock}).listRelationships(tenantId,{partyId,direction:'sideways'}),error=>error.code===PERSISTENCE_CODES.INVALID);
  assert.equal(f.calls.length,0);
});

test('a new primary contact first demotes the active primary of the same party and type in the same transaction',async()=>{
  const f=fixture();
  await createCrmRepository({tenantPool:f.pool,clock}).createContact({tenantId,partyId,type:'email',value:'a@b.invalid',isPrimary:true,actorIdentityId:actor});
  const demote=f.calls.findIndex(call=>call.sql.includes('/*contact:demote-primary*/'));
  const insert=f.calls.findIndex(call=>call.sql.includes('/*contact:insert*/'));
  assert.ok(demote>0&&demote<insert,'demote precedes insert');
  assert.ok(f.calls.findIndex(call=>call.sql==='BEGIN')<demote&&insert<f.calls.findIndex(call=>call.sql==='COMMIT'));
  const call=f.calls[demote];
  assert.match(call.sql,/UPDATE contact_points SET is_primary=false,version=version\+1/);
  assert.match(call.sql,/WHERE tenant_id=\$1 AND party_id=\$2 AND type=\$3 AND is_primary AND status='active'/);
  assert.deepEqual(call.values,[tenantId,partyId,'email',now]);
});

test('demoting the old primary contact appends a history event naming the replacement',async()=>{
  const old='99999999-9999-4999-8999-999999999999';
  const f=scriptedPool(sql=>sql.includes('/*membership:active*/')?{rows:[{active:true}],rowCount:1}:sql.includes('/*contact:demote-primary*/')?{rows:[{contact_id:old}],rowCount:1}:sql.includes('/*contact:insert*/')?{rows:[contactRow],rowCount:1}:{rows:[],rowCount:1});
  await createCrmRepository({tenantPool:f.pool,clock}).createContact({tenantId,partyId,type:'email',value:'a@b.invalid',isPrimary:true,actorIdentityId:actor,contactId:'88888888-8888-4888-8888-888888888888'});
  const event=f.calls.find(call=>call.sql.includes('party_events')&&call.values?.includes(old));
  assert.ok(event,'a party_events row targets the demoted contact');
  assert.ok(event.values.includes('contact.updated'));
});

test('non-primary contacts leave existing primaries alone',async()=>{
  for(const isPrimary of [false,undefined]){
    const f=fixture();
    await createCrmRepository({tenantPool:f.pool,clock}).createContact({tenantId,partyId,type:'phone',value:'+15550100',isPrimary,actorIdentityId:actor});
    assert.equal(f.calls.some(call=>call.sql.includes('/*contact:demote-primary*/')),false);
  }
});

test('party search escapes LIKE wildcards and the escape character before binding',async()=>{
  for(const [search,bound] of [['%','\\%'],['_a','\\_a'],['a\\b','a\\\\b'],['50%_off','50\\%\\_off'],['Ada','Ada']]){
    const f=scriptedPool(()=>({rows:[],rowCount:0}));
    await createCrmRepository({tenantPool:f.pool,clock}).listParties(tenantId,{search,limit:10});
    const call=f.calls.find(item=>item.sql.includes('/*party:list*/'));
    assert.deepEqual(call.values,[tenantId,null,bound,10,0],search);
    assert.match(call.sql,/ILIKE '%' \|\| \$3 \|\| '%' ESCAPE '\\'/);
  }
});
