import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import {ASSETS} from '../../shared/wallet-funding.js';
import {createJupiterQuotes} from '../jupiter-wallet-quotes.js';
import {jupiterSwapStatus,saveJupiterSwap,openJupiterPair} from '../jupiter-swap-policy.js';
import walletRouter from '../moonpay-ramps-routes.js';
import pool from '../db.js';

const admin = {id:'test-admin',role:'super_admin',status:'active'};
const request=(enabled,version)=>({user:admin,ip:'127.0.0.1',body:{enabled,version}});
const query={body:{from:'USDC',to:'DUC',amount:'10'}};
const disabled=err=>err.status===403&&err.code==='JUPITER_SWAP_DISABLED';
const response={ok:true,json:async()=>({inputMint:ASSETS.USDC.mint,outputMint:ASSETS.DUC.mint,inAmount:'10000000',outAmount:'1000000'})};

function fixture(){
  let original;
  const db={
    row:null,audits:[],
    async getConnection(){return db;},
    async beginTransaction(){original=db.row;},
    async commit(){},async rollback(){db.row=original;},release(){},
    async query(sql,params){
      if(sql.startsWith('INSERT INTO audit_logs')){
        if(db.rejectAudit)throw Error('audit unavailable');
        db.audits.push(params);return [{}];
      }
      if(sql.startsWith('UPDATE entity_records')){
        assert.deepEqual(params.slice(1),['WalletSwapPolicy','jupiter']);
        db.row=JSON.parse(params[0]);return [{affectedRows:1}];
      }
      assert.deepEqual(params.slice(0,2),['WalletSwapPolicy','jupiter']);
      if(sql.startsWith('INSERT INTO entity_records')){db.row??=JSON.parse(params[2]);return [{}];}
      assert.match(sql,/^SELECT record_json FROM entity_records WHERE entity_name=\? AND id=\?/);
      return [db.row?[{record_json:JSON.stringify(db.row)}]:[]];
    }
  };
  return db;
}

test('default is off, malformed rows and database failures never permit Jupiter requests',async()=>{
  const db=fixture();
  let contacted=false;
  const quote=createJupiterQuotes({db,fetchImpl:async()=>{contacted=true;return response;}});
  assert.deepEqual(await jupiterSwapStatus(db),{success:true,enabled:false,version:0});
  await assert.rejects(quote(query),disabled);
  db.row={enabled:'true',version:1};
  await assert.rejects(quote(query),{status:503});
  db.query=async()=>{throw Error('offline');};
  await assert.rejects(quote(query),/offline/);
  assert.equal(contacted,false);
});

test('only active Super Admin or root outside previews and demo can write a versioned boolean',async()=>{
  const db=fixture(),req=request(true,0);
  for(const role of ['merchant_admin','customer','ambassador','admin','staff']){
    await assert.rejects(saveJupiterSwap({...req,user:{...admin,role}},db),{status:403});
  }
  for(const context of [{actor:{}},{merchantContext:{}},{demoSession:true},{merchantPreview:true},
    {user:{...admin,status:'inactive'}},{user:{...admin,is_impersonating:true}},{user:{...admin,profile:{is_demo:true}}}]){
    await assert.rejects(saveJupiterSwap({...req,...context},db),{status:403});
  }
  for(const body of [{enabled:true},{enabled:'true',version:0},{enabled:true,version:0,merchant_id:'one'}]){
    await assert.rejects(saveJupiterSwap({...req,body},db),{status:400});
  }
  assert.equal(db.row,null);
  assert.deepEqual(await saveJupiterSwap(req,db),{success:true,enabled:true,version:1});
  await assert.rejects(saveJupiterSwap(request(false,0),db),{status:409});
  db.rejectAudit=true;
  await assert.rejects(saveJupiterSwap(request(false,1),db),/audit/);
  assert.equal(db.row.enabled,true);
  db.rejectAudit=false;
  assert.deepEqual(await saveJupiterSwap({...request(false,1),user:{...admin,role:'root_admin'}},db),{success:true,enabled:false,version:2});
  assert.equal(db.audits.length,2);
  assert.deepEqual(JSON.parse(db.audits[1][5]),{before:true,enabled:false,version:2});
});

test('turning off blocks cached and in-flight quotes, then a new activation requires a fresh quote',async()=>{
  const db=fixture();let count=0,time=100;
  const quote=createJupiterQuotes({db,env:{},now:()=>time,fetchImpl:async()=>{count++;return response;}});
  await saveJupiterSwap(request(true,0),db);
  await quote(query);await quote(query);assert.equal(count,1);
  await saveJupiterSwap(request(false,1),db);
  await assert.rejects(quote(query),disabled);
  time+=2300;
  await saveJupiterSwap(request(true,2),db);
  await quote(query);assert.equal(count,2);
  const pending=createJupiterQuotes({db,env:{},fetchImpl:async()=>{await saveJupiterSwap(request(false,3),db);return response;}});
  await assert.rejects(pending(query),disabled);
});

test('same link refuses disabled swaps, redirects only to the intended mint pair when on, then closes again',async()=>{
  const db=fixture(),app=express();
  app.get('/swap/:from/:to',openJupiterPair(db));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  try{
    const link=(to='DUC')=>fetch('http://127.0.0.1:'+server.address().port+'/swap/USDC/'+to,{redirect:'manual'});
    assert.equal((await link()).status,403);
    await saveJupiterSwap(request(true,0),db);
    const r=await link();
    assert.equal(r.status,302);
    assert.match(r.headers.get('cache-control'),/no-store/);
    assert.equal(r.headers.get('location'),'https://jup.ag/swap/'+ASSETS.USDC.mint+'-'+ASSETS.DUC.mint+'?ref=opentill');
    assert.equal((await link('OTHER')).status,400);
    await saveJupiterSwap(request(false,1),db);
    assert.equal((await link()).status,403);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});

test('real wallet routes enforce public off status, anonymous write denial, and admin-only activation',async()=>{
  const db=fixture(),app=express();
  const query0=pool.query,connect0=pool.getConnection;
  pool.query=db.query;pool.getConnection=db.getConnection;
  app.use(express.json(),(req,res,next)=>{if(req.get('test-role'))req.user={...admin,role:req.get('test-role')};next();},walletRouter);
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  try{
    const post=(name,body={},role='')=>fetch('http://127.0.0.1:'+server.address().port+'/api/functions/'+name,{method:'POST',headers:{'Content-Type':'application/json','test-role':role},body:JSON.stringify(body)});
    const result=await post('getJupiterSwapStatus');
    assert.match(result.headers.get('cache-control'),/no-store/);
    assert.deepEqual(await result.json(),{success:true,enabled:false,version:0});
    assert.equal((await post('saveJupiterSwap',request(true,0).body)).status,401);
    assert.equal((await post('saveJupiterSwap',request(true,0).body,'admin')).status,403);
    assert.equal((await post('getJupiterWalletQuote',query.body)).status,403);
    assert.equal((await post('saveJupiterSwap',request(true,0).body,'super_admin')).status,200);
    assert.equal((await (await post('getJupiterSwapStatus')).json()).enabled,true);
    assert.equal((await post('saveJupiterSwap',request(false,1).body,'super_admin')).status,200);
    assert.equal((await post('getJupiterWalletQuote',query.body)).status,403);
  }finally{pool.query=query0;pool.getConnection=connect0;server.closeAllConnections();await new Promise(r=>server.close(r));}
});

test('all wallet and vault entry points share the gated component, with no legacy swap action',()=>{
  const source=path=>readFileSync(new URL('../../src/'+path,import.meta.url),'utf8');
  for(const file of ['pages/SMPFWallet.jsx','pages/MoonPay.jsx','components/portal/CustomerInlineWallet.jsx','pages/DUCVault.jsx']){
    assert.match(source(file),/<JupiterQuote/);
    assert.doesNotMatch(source(file),/swapDUCViaJupiter|jup\.ag\/swap/);
  }
  const component=source('components/smpf/JupiterQuote.jsx');
  assert.doesNotMatch(component,/jupiterURL/);
  assert.match(component,/\/api\/wallet\/jupiter\/swap/);
  let enabled=false;
  const mod={exports:{}};
  const require=name=>name==='@/hooks/useJupiterSwap'?()=>({enabled,version:1}):{};
  const code=transformSync(component,{loader:'jsx',format:'cjs'}).code;
  vm.runInNewContext(code,{module:mod,exports:mod.exports,require,React:{createElement:type=>type}});
  assert.equal(mod.exports.default({}),null);
  enabled=true;assert.equal(typeof mod.exports.default({}),'function');
  assert.match(source('components/superadmin/VaultManager.jsx'),/<JupiterSwapControl/);
  assert.match(source('components/superadmin/PaymentSettingsManager.jsx'),/<JupiterSwapControl/);
});
