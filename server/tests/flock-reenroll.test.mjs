import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import { digest } from '../flock-relay.js';

// Dispatch through the production router in memory, replacing only the MySQL pool.
const dbUrl=new URL('../db.js',import.meta.url).href;
const shim=registerHooks({load(url,context,next) {
  if(url===dbUrl) return {shortCircuit:true,format:'module',source:'export default {};'};
  return next(url,context);
}});
const {default:pool}=await import('../db.js');
shim.deregister();
const {agentRoutes}=await import('../flock-routes.js');

function fixture(id) {
  const code=randomBytes(32).toString('base64url');
  const node={id,status:'active',role:'builder',profile:{}};
  const writes=[];
  pool.getConnection=async()=>({
    async beginTransaction(){}, async commit(){}, async rollback(){}, release(){},
    async query(sql,params) {
      if(sql.includes('WHERE n.code_hash=?')) {
        return [!writes.length && params[0]===digest(code) ? [node] : []];
      }
      assert.match(sql,/^UPDATE flock_nodes SET code_hash=NULL, expires_at=NULL, token_hash=\? WHERE id=\?/);
      writes.push(params);
      return [{affectedRows:1}];
    }
  });
  const post=body=>new Promise((resolve,reject)=>{
    const req={method:'POST',url:'/api/flock/agent/enroll',ip:'192.0.2.'+id,body};
    const res={
      statusCode:200,
      status(status){this.statusCode=status;return this;},
      json(data){resolve({status:this.statusCode,data});}
    };
    agentRoutes(req,res,error=>reject(error || Error('Enrollment route not found')));
  });
  return {code,post,writes};
}

test('a different hostname leaves the same code usable once for its assigned node',async()=>{
  const {code,post,writes}=fixture(2);
  const wrong=await post({code,replace_hostname:'node3.opentill.io'});
  assert.equal(wrong.status,403);
  assert.equal(writes.length,0);
  const request={code,replace_hostname:'node2.opentill.io'};
  const {status,data}=await post(request);
  assert.equal(status,200);
  assert.equal(data.hostname,request.replace_hostname);
  assert.match(data.token,/^[\w-]{43}$/);
  assert.deepEqual(writes,[[digest(data.token),2]]);
  assert.equal((await post(request)).status,403);
  assert.equal(writes.length,1);
});

test('replacement requires an exact hostname string even for a valid code',async()=>{
  const {code,post,writes}=fixture(3);
  for(const replace_hostname of [null,'',false,3,{},['node3.opentill.io'],'NODE3.opentill.io','node3.opentill.io ']) {
    assert.equal((await post({code,replace_hostname})).status,403);
  }
  assert.equal(writes.length,0);
});

test('first enrollment still accepts a code alone',async()=>{
  const {code,post,writes}=fixture(20);
  const {status,data}=await post({code});
  assert.equal(status,200);
  assert.equal(data.hostname,'node20.opentill.io');
  assert.deepEqual(writes,[[digest(data.token),20]]);
});
