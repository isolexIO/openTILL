import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import express from 'express';
import pool from '../db.js';
import {trainingUser, getTrainingProgress, submitTrainingModule} from '../ambassador-training.js';
import trainingRoutes from '../ambassador-training-routes.js';

after(async () => { await pool.end(); });
const COURSE = {id:'ambassador-foundations',version:1,modules:['first','second'].map(id => ({id,questions:[
  {id:id+'-q1',options:[{id:'a'},{id:'b'}],answer:'b',explanation:'Review the verified account status.'},
  {id:id+'-q2',options:[{id:'a'},{id:'b'}],answer:'a',explanation:'Keep recovery material private.'},
]}))};
const req = (id='alice', moduleId='first', changes={}) => ({user:{id,role:'ambassador'},params:{moduleId},body:{version:1,practice_complete:true,answers:{[moduleId+'-q1']:'b',[moduleId+'-q2']:'a'}},...changes});
const makeStore = ({records={},users={alice:{id:'alice',role:'ambassador',status:'active'},bob:{id:'bob',role:'ambassador',status:'active'}}}={}) => {
  const state={records:structuredClone(records),writes:[],reads:[],commits:0,rollbacks:0};
  let lock=Promise.resolve();
  const read=async(sql,values) => {
    state.reads.push({sql,values});
    assert.equal(values[0],'AmbassadorTrainingProgress');
    return [Object.hasOwn(state.records,values[1]) ? [{record_json:JSON.stringify(state.records[values[1]])}] : []];
  };
  return {state,query:read,getConnection:async()=>{
    let unlock=null,before=null;
    return {
      beginTransaction:async()=>{},
      query:async(sql,values)=>{
        if(sql.includes('FROM users')) {
          assert.match(sql,/FOR UPDATE$/);
          const preceding=lock;lock=new Promise(resolve=>{unlock=resolve;});await preceding;
          before=structuredClone(state.records);
          return [users[values[0]] ? [users[values[0]]] : []];
        }
        if(sql.startsWith('SELECT')) {assert.match(sql,/FOR UPDATE$/);assert.ok(unlock,'Own account must be locked before progress');return read(sql,values);}
        if(sql.startsWith('INSERT INTO entity_records')) {
          assert.ok(unlock);assert.equal(values[0],'AmbassadorTrainingProgress');
          state.writes.push({id:values[1],value:JSON.parse(values[2])});state.records[values[1]]=JSON.parse(values[2]);return [{}];
        }
        throw Error('Unexpected query');
      },
      commit:async()=>{state.commits++;},
      rollback:async()=>{state.rollbacks++;if(before)state.records=before;},
      release:()=>{if(unlock)unlock();},
    };
  }};
};

test('progress is private to the authenticated account regardless of requested identities',async()=>{
  const db=makeStore({records:{alice:{course_id:COURSE.id,version:1,completed_modules:['first','unknown'],updated_at:'2026-11-23T12:00:00Z',secret:'do not expose'},bob:{course_id:COURSE.id,version:1,completed_modules:['second']}}});
  const result=await getTrainingProgress({...req(),query:{user_id:'bob'},body:{user_id:'bob'}},db,COURSE);
  assert.deepEqual(result,{success:true,course_id:COURSE.id,version:1,completed_modules:['first'],updated_at:'2026-11-23T12:00:00Z'});
  assert.equal(db.state.reads[0].values[1],'alice');
  assert.equal(JSON.stringify(result).includes('do not expose'),false);
});

test('anonymous, unrelated roles and impersonated writes are rejected',async()=>{
  assert.throws(()=>trainingUser({}),e=>e.status===401);
  for(const role of ['customer','merchant_owner','builder']) assert.throws(()=>trainingUser({user:{id:'alice',role}}),e=>e.status===403);
  for(const role of ['ambassador','dealer_admin','dealer_staff','root_admin','super_admin','admin']) assert.equal(trainingUser({user:{id:'alice',role}}),'alice');
  for(const extra of [{merchantPreview:true},{actor:{id:'admin'}},{user:{id:'alice',role:'root_admin',is_impersonating:true}}]) {
    await assert.rejects(submitTrainingModule(req('alice','first',extra),makeStore(),COURSE),e=>e.status===403);
  }
});

test('module submissions reject foreign fields, stale versions and malformed answers without writes',async()=>{
  const good=req();
  const cases=[
    [{...good.body,user_id:'bob'},400],
    [{...good.body,dealer_id:'another-ambassador'},400],
    [{...good.body,version:0},409],
    [{...good.body,version:'1'},409],
    [{...good.body,practice_complete:false},400],
    [{...good.body,answers:[]},400],
    [{...good.body,answers:{'first-q1':'b'}},400],
    [{...good.body,answers:{'first-q1':'b','first-q2':'a',extra:'a'}},400],
    [{...good.body,answers:{'first-q1':'forged','first-q2':'a'}},400],
  ];
  const db=makeStore();
  for(const [body,status] of cases)await assert.rejects(submitTrainingModule({...good,body},db,COURSE),e=>e.status===status);
  await assert.rejects(submitTrainingModule({...good,params:{moduleId:'missing'}},db,COURSE),e=>e.status===404);
  assert.equal(db.state.writes.length,0);
});

test('incorrect quiz feedback cannot complete a module or alter existing progress',async()=>{
  const db=makeStore({records:{alice:{course_id:COURSE.id,version:1,completed_modules:['second']}}});
  const request=req();request.body.answers['first-q1']='a';
  const result=await submitTrainingModule(request,db,COURSE);
  assert.equal(result.passed,false);assert.deepEqual(result.feedback.map(item=>item.correct),[false,true]);
  assert.deepEqual(db.state.records.alice.completed_modules,['second']);
  assert.equal(db.state.writes.length,0);
});

test('completion merges current modules and repeat submission is idempotent',async()=>{
  const db=makeStore({records:{alice:{course_id:COURSE.id,version:1,completed_modules:['second']},bob:{keep:'other account'}}});
  const first=await submitTrainingModule(req(),db,COURSE,Date.parse('2026-11-23T12:00:00Z'));
  assert.deepEqual(first.completed_modules,['first','second']);assert.equal(first.passed,true);
  const second=await submitTrainingModule(req(),db,COURSE,Date.parse('2026-11-24T12:00:00Z'));
  assert.deepEqual(second,first);assert.equal(db.state.writes.length,1);
  assert.deepEqual(db.state.records.bob,{keep:'other account'});
});

test('concurrent first completions keep both modules',async()=>{
  const db=makeStore();
  await Promise.all([submitTrainingModule(req(),db,COURSE),submitTrainingModule(req('alice','second'),db,COURSE)]);
  assert.deepEqual(db.state.records.alice.completed_modules,['first','second']);
  assert.equal(db.state.commits,2);
});

test('a new course version requires completing its modules again',async()=>{
  const db=makeStore({records:{alice:{course_id:COURSE.id,version:0,completed_modules:['first','second'],updated_at:'2026-10-01T12:00:00Z'}}});
  assert.deepEqual((await getTrainingProgress(req(),db,COURSE)).completed_modules,[]);
  await submitTrainingModule(req(),db,COURSE);
  assert.equal(db.state.records.alice.version,1);assert.deepEqual(db.state.records.alice.completed_modules,['first']);
});

test('unreadable stored progress is not overwritten with an empty completion record',async()=>{
  const db=makeStore({records:{alice:'corrupted-record'}});
  await assert.rejects(getTrainingProgress(req(),db,COURSE),e=>e.code==='TRAINING_PROGRESS_UNAVAILABLE');
  await assert.rejects(submitTrainingModule(req(),db,COURSE),e=>e.code==='TRAINING_PROGRESS_UNAVAILABLE');
  assert.equal(db.state.records.alice,'corrupted-record');
  assert.equal(db.state.writes.length,0);assert.equal(db.state.rollbacks,1);
});

test('account removal, suspension or role revocation before commit prevents progress writes',async()=>{
  for(const user of [undefined,{id:'alice',role:'ambassador',status:'suspended'},{id:'alice',role:'customer',status:'active'}]) {
    const db=makeStore({users:user?{alice:user}:{}});
    await assert.rejects(submitTrainingModule(req(),db,COURSE),e=>[401,403].includes(e.status));
    assert.equal(db.state.writes.length,0);assert.equal(db.state.rollbacks,1);
  }
});

test('progress is deliberately absent from generic entity CRUD and the dedicated route requires sign-in',async()=>{
  const source=readFileSync(new URL('../index.js',import.meta.url),'utf8');
  const entityList=source.match(/const entityNames = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(entityList);assert.equal(entityList[1].includes('AmbassadorTrainingProgress'),false);
  const app=express();app.use(express.json());app.use(trainingRoutes);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  try {
    const origin=`http://127.0.0.1:${server.address().port}`;
    const get=await fetch(origin+'/api/ambassador-training');assert.equal(get.status,401);
    const post=await fetch(origin+'/api/ambassador-training/modules/first',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(req().body)});assert.equal(post.status,401);
  } finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
