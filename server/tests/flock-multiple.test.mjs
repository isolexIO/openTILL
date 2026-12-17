import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,rename,symlink,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {agentOptions,nodeIdentity} from '../../scripts/flock-node.mjs';
import {installCommands} from '../../src/lib/flockInstall.js';
import {addOperatorNode} from '../flock-store.js';
import {operatorSession} from '../flock-operator.js';

test('the selected node is explicit in all operating systems, with no shell input from the user',()=>{
  for (const id of [2,3,10,19,20]) for (const shell of ['powershell','cmd','unix']) {
    const commands=installCommands(shell,id);
    for(const key of ['enroll','reenroll','host','start']){
      const command=({host:'--host-stats',start:undefined,enroll:'enroll',reenroll:'reenroll'})[key];
      assert.deepEqual(agentOptions(commands[key].split(' ').slice(2)),{profile:'node'+id,command});
    }
    assert.equal(commands.verify,installCommands(shell).verify);
  }
  for (const id of [1,21,'3',3.1,NaN,'2 && exit']) assert.throws(()=>installCommands('cmd',id));
  for (const profile of ['node1','node21','Node3','node03','../node3','node3/','node3\n','node3.opentill.io','',undefined])
    assert.throws(()=>agentOptions(['enroll','--node',profile]));
  assert.throws(()=>agentOptions(['--node','node3','--node','node4']));
  assert.throws(()=>agentOptions(['enroll','--node','node4','unexpected']));
  assert.deepEqual(agentOptions(['reenroll']),{command:'reenroll',profile:null});
});

test('one home handles two named nodes and the original installation, with scoped rotation',async t=>{
  const home=await mkdtemp(join(tmpdir(),'flock-multi-'));
  t.after(()=>rm(home,{force:true,recursive:true}));
  const start=profile=>nodeIdentity(false,{home,profile});
  let posts=0;
  function enroll(profile,letter,replace=false,other=false) {
    const hostname=(profile || 'node2')+'.opentill.io';
    return nodeIdentity(true,{home,profile,replace,prompt:()=> 'x'.repeat(43),fetchImpl:async (_,options)=>{
      posts++;
      const {replace_hostname}=JSON.parse(options.body);
      assert.equal(replace_hostname,profile || replace ? hostname : undefined);
      return Response.json({hostname:other?'node9.opentill.io':hostname,token:letter.repeat(43)});
    }});
  }
  const original=await enroll(null,'a');
  const [one,two]=await Promise.all([enroll('node3','b'),enroll('node4','c')]);
  await assert.rejects(enroll('node3','d'),/already exists/);
  assert.equal(posts,3);
  await assert.rejects(enroll('node3','d',true,true),/Enrollment failed/);
  assert.deepEqual(await start('node3'),one);
  const updated=await enroll('node3','d',true);
  assert.deepEqual(await start('node3'),updated);
  assert.deepEqual(await start('node4'),two);
  assert.deepEqual(await start(null),original);
  const root=join(home,'.opentill-flock');
  await rename(join(root,'node3'),join(root,'node5'));
  await assert.rejects(start('node5'),/private identity/);
  if (process.platform==='win32') {
    const files={lstat:path=>path===root ? lstat(path) : Promise.resolve({isDirectory:()=>false})};
    await assert.rejects(nodeIdentity(false,{home,profile:'node6',files}),/Check access/);
  } else {
    await symlink(join(root,'node4'),join(root,'node6'),'dir');
    await assert.rejects(enroll('node6','e',true),/Check access/);
  }
  assert.equal(posts,5);
});

test('the add-node action is wallet session bound and never accepts an admin or impersonation context',async()=>{
  const user={id:'operator',status:'active',role:'builder',profile:{}};
  const req={user,body:{action:'overview'},get:()=> 'session-a',loginWallet:'linked'};
  const db={query:async()=>[[{id:2}]]};
  const session_id=await operatorSession(db,req);
  req.body={action:'add_node',after_node_id:2,session_id};
  assert.equal(await operatorSession(db,req),session_id);
  await assert.rejects(operatorSession(db,{...req,get:()=> 'session-b'}),e=>e.status===409);
  for(const overrides of [{actor:{}},{demoSession:true},{merchantPreview:true},{merchantContext:{}},
    {user:{...user,role:'super_admin'}},{user:{...user,is_impersonating:true}}])
    await assert.rejects(addOperatorNode(db,{...req,...overrides}),e=>e.status===403);
  for(const fields of [{after_node_id:1},{after_node_id:'2'},{email:'other@example.test'},{node_id:3},{hostname:'node9.opentill.io'}])
    await assert.rejects(addOperatorNode(db,{...req,body:{...req.body,...fields}}),e=>e.status===400);
});
