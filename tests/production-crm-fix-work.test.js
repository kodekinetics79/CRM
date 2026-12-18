import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createCrmRepository} from '../server/production/crmService.js';
import {PERSISTENCE_CODES} from '../server/persistence/index.js';

const now='2026-11-12T02:00:00.000Z';
const clock=()=>new Date(now);
const tenantId=randomUUID(),subjectId=randomUUID(),actor=randomUUID(),ownerId=randomUUID();

function scriptedPool(responder){
  const calls=[];
  const session={async query(sql,values=[]){
    const text=String(sql).trim();
    calls.push({sql:text,values});
    if(['BEGIN','COMMIT','ROLLBACK'].includes(text))return {rows:[],rowCount:0};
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

const activityFixture=()=>scriptedPool(sql=>{
  if(sql.includes('/*subject:get*/'))return {rows:[{tenant_id:tenantId,subject_id:subjectId,subject_type:'party',version:1}],rowCount:1};
  if(sql.includes('/*membership:active*/'))return {rows:[{active:true}],rowCount:1};
  if(sql.includes('/*activity:insert*/'))return {rows:[{tenant_id:tenantId,activity_id:randomUUID(),subject_id:subjectId,activity_type:'call',summary:'Called',outcome:null,actor_identity_id:actor,occurred_at:now,created_at:now}],rowCount:1};
  return null;
});
const activity=changes=>({tenantId,subjectId,activityType:'call',summary:'Called',actorIdentityId:actor,...changes});

test('activities dated after the server clock are refused before any SQL so they cannot vanish from the timeline',async()=>{
  for(const occurredAt of ['2026-11-12T02:00:00.001Z','2027-01-01T00:00:00.000Z']){
    const f=activityFixture();
    await assert.rejects(()=>createCrmRepository({tenantPool:f.pool,clock}).createActivity(activity({occurredAt})),error=>{
      assert.equal(error.code,PERSISTENCE_CODES.INVALID);
      assert.match(error.message,/future/i);
      return true;
    });
    assert.equal(f.calls.length,0,occurredAt);
  }
});

test('activities dated now, in the past, or omitted are still recorded with that instant',async()=>{
  for(const [occurredAt,expected] of [['2026-11-12T01:59:59.999Z','2026-11-12T01:59:59.999Z'],[now,now],['2026-11-12T03:00:00+01:00','2026-11-12T02:00:00.000Z'],[undefined,now]]){
    const f=activityFixture();
    await createCrmRepository({tenantPool:f.pool,clock}).createActivity(activity({occurredAt}));
    assert.equal(f.calls.find(call=>call.sql.includes('/*activity:insert*/')).values[7],expected,String(occurredAt));
  }
});

const taskRow=(id,createdAt,updatedAt)=>({tenant_id:tenantId,task_id:id,subject_id:subjectId,title:'T',status:'open',owner_identity_id:ownerId,due_at:null,reminder_at:null,completed_at:null,version:3,created_at:createdAt,updated_at:updatedAt});
const noteRow=(id,createdAt,updatedAt)=>({tenant_id:tenantId,note_id:id,subject_id:subjectId,title:'N',current_revision:2,version:3,created_at:createdAt,updated_at:updatedAt});

test('task and note pagination keys on immutable created_at, so an edited row is not dropped mid-pagination',async()=>{
  const [a,b,c]=[randomUUID(),randomUUID(),randomUUID()];
  const edited='2026-11-12T01:30:00.000Z';
  const cases=[
    ['task','/*task:list*/','task_id',(id,created)=>taskRow(id,created,edited),'listTasks','tasks','taskId'],
    ['note','/*note:list*/','note_id',(id,created)=>noteRow(id,created,edited),'listNotes','notes','noteId']
  ];
  for(const [kind,marker,idColumn,row,method,key,idKey] of cases){
    const f=scriptedPool(sql=>sql.includes(marker)?{rows:[row(a,'2026-11-12T01:00:00.000Z'),row(b,'2026-11-12T00:59:00.000Z'),row(c,'2026-11-12T00:58:00.000Z')],rowCount:3}:null);
    const repository=createCrmRepository({tenantPool:f.pool,clock});
    const page=await repository[method](tenantId,{subjectId,limit:2});
    const call=f.calls.find(item=>item.sql.includes(marker));
    assert.match(call.sql,/created_at<=\$3::timestamptz/,kind);
    assert.match(call.sql,new RegExp(`\\(created_at,${idColumn}\\)<\\(\\$4::timestamptz,\\$5::uuid\\)`),kind);
    assert.match(call.sql,new RegExp(`ORDER BY created_at DESC,${idColumn} DESC`),kind);
    assert.doesNotMatch(call.sql,/updated_at<=|\(updated_at,|ORDER BY updated_at/,kind);
    assert.deepEqual(page[key].map(item=>item[idKey]),[a,b],kind);
    const cursor=JSON.parse(Buffer.from(page.nextCursor,'base64url').toString('utf8'));
    assert.deepEqual([cursor.kind,cursor.lastAt,cursor.lastId,cursor.asOf],[kind,'2026-11-12T00:59:00.000Z',b,now],kind);
    await repository[method](tenantId,{subjectId,limit:2,cursor:page.nextCursor});
    const next=f.calls.filter(item=>item.sql.includes(marker)).at(-1);
    assert.deepEqual(next.values.slice(2,5),[now,'2026-11-12T00:59:00.000Z',b],kind);
  }
});

test('editing a task re-enqueues its reminder for the new version because stale-version jobs are suppressed by the processor',async()=>{
  const taskId=randomUUID(),enqueued=[];
  const current={tenant_id:tenantId,task_id:taskId,subject_id:subjectId,title:'Old',details:null,status:'open',owner_identity_id:ownerId,due_at:null,reminder_at:'2026-11-13T00:00:00.000Z',completed_at:null,version:4,created_at:now,updated_at:now};
  const f=scriptedPool(sql=>{
    if(sql.includes('/*task:lock*/'))return {rows:[current],rowCount:1};
    if(sql.includes('/*membership:active*/'))return {rows:[{active:true}],rowCount:1};
    if(sql.includes('/*task:update*/'))return {rows:[{...current,title:'New',version:5}],rowCount:1};
    return {rows:[],rowCount:1};
  });
  const jobRepository={async enqueueInTransaction(_session,input){enqueued.push(input);}};
  await createCrmRepository({tenantPool:f.pool,jobRepository,clock}).updateTask({tenantId,taskId,expectedVersion:4,title:'New',actorIdentityId:actor});
  assert.equal(enqueued.length,1);
  assert.deepEqual(enqueued[0].payload,{taskId,subjectId,expectedTaskVersion:5});
  assert.equal(enqueued[0].idempotencyKey,`crm.task-reminder:${taskId}:5`);
});
