import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pool from '../db.js';
import router, {validateStakingProviderDraft} from '../staking-provider-routes.js';
import {effectiveStakingRecord,stakingEntityWriteGuard} from '../staking-retirement.js';
import {validateVaultSettings} from '../vault-settings-routes.js';

after(()=>pool.end());
const input = (extra={}) => ({provider_name:'Future provider',website_url:'https://staking.vendor.com/',documentation_url:'https://docs.vendor.com/staking',api_base_url:'https://api.vendor.com/v1',credential_reference:'STAKING_PROVIDER_API_KEY',expected_version:0,...extra});
test('provider configuration accepts only an inactive draft without secret-bearing or local URLs',()=>{
  assert.equal(validateStakingProviderDraft(input()).credential_reference,'STAKING_PROVIDER_API_KEY');
  assert.equal(validateStakingProviderDraft(input({credential_reference:'EXTERNAL_PROVIDER_API_KEY'})).credential_reference,'EXTERNAL_PROVIDER_API_KEY');
  for(const extra of [
    {enabled:true},{private_key:'private'},{api_key:'private'},{status:'active'},
    {expected_version:-1},{expected_version:'0'},{credential_reference:'a-secret-token'},
    {credential_reference:'DATABASE_PASSWORD'},{credential_reference:'EXTERNAL_PROVIDER_'},{credential_reference:'EXTERNAL_PROVIDER_key'},
    {api_base_url:'http://api.vendor.com/'},{api_base_url:'https://api.vendor.com/?key=secret'},
    {api_base_url:'https://user:secret@api.vendor.com/'},{api_base_url:'https://127.0.0.1/'},
    {api_base_url:'https://[::1]/'},{api_base_url:'https://server.local/'},{api_base_url:'https://api.vendor.com:8443/'},
    {documentation_url:'javascript:alert(1)'},{website_url:'https://api.vendor.com/#token=secret'},
    {provider_name:''}, {provider_name:'a\nname'}
  ]) assert.throws(()=>validateStakingProviderDraft(input(extra)),{status:400});
});
test('retired merchant flags are inert without deleting the original historical object',()=>{
  const old={id:'m',duc_stake_required:true,duc_stake_amount:50000,settings:{duc_stake_required:true,duc_stake_amount:3000,receipt_logo:'saved'}};
  const current=effectiveStakingRecord('Merchant',old);
  assert.equal(current.duc_stake_required,false);assert.equal(current.duc_stake_amount,0);
  assert.equal(current.settings.duc_stake_required,false);assert.equal(current.settings.receipt_logo,'saved');
  assert.equal(old.duc_stake_required,true);assert.equal(old.settings.duc_stake_amount,3000);
  const vault=effectiveStakingRecord('DUCVaultSettings',{staking_apy:12,staking_lockup_days:90,staking_vault_address:'old',cc_reward_rate:0.1});
  assert.deepEqual(vault,{cc_reward_rate:0.1});
  assert.deepEqual(validateVaultSettings({cc_reward_rate:0.1}),{cc_reward_rate:0.1});
  for(const key of ['staking_apy','staking_lockup_days','staking_vault_address'])assert.throws(()=>validateVaultSettings({[key]:1}),{status:410});
});
test('live draft routes enforce fresh Super Admin authority, versioning and atomic audit; retired writes cannot re-enable staking',async t=>{
  const originalQuery=pool.query,originalConnection=pool.getConnection;
  let user={id:'root',role:'super_admin',status:'active',profile:{}},config=null,pending=null,audits=[],auditFails=false;
  let reqContext={};
  async function query(sql,args){
    if(sql.startsWith('SELECT id,role,status,profile FROM users'))return [[user]];
    if(sql.startsWith('SELECT record_json FROM entity_records'))return [config?[{record_json:config}]:[]];
    throw Error('Unexpected query: '+sql);
  }
  const conn={
    beginTransaction:async()=>{pending={config:config?structuredClone(config):null,audits:[...audits]};},
    commit:async()=>{pending=null;},rollback:async()=>{if(pending){config=pending.config;audits=pending.audits;pending=null;}},release:()=>{},
    query:async(sql,args)=>{
      if(sql.startsWith('INSERT IGNORE INTO entity_records')){config ||= JSON.parse(args[2]);return [{}];}
      if(sql.startsWith('UPDATE entity_records SET record_json=')){config=JSON.parse(args[0]);return [{}];}
      if(sql.startsWith('INSERT INTO audit_logs')){if(auditFails)throw Error('Audit unavailable');audits.push(args);return [{}];}
      return query(sql,args);
    }
  };
  pool.query=query;pool.getConnection=async()=>conn;
  const app=express();app.use(express.json());
  app.use((req,res,next)=>{Object.assign(req,reqContext);next();});app.use(router);
  let genericWrites=0;
  app.use('/api/entities/:entity',stakingEntityWriteGuard,(req,res)=>{genericWrites++;res.json({success:true});});
  app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  async function request(path,method='GET',body){const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return{status:response.status,body:await response.json()};}
  try{
    await t.test('anonymous and non-root roles cannot read or write provider drafts',async()=>{
      assert.equal((await request('/api/staking-provider/admin')).status,401);
      for(const role of ['admin','merchant_owner','ambassador','staff']){
        reqContext={user:{id:'root',role,profile:{}}};
        assert.equal((await request('/api/staking-provider/admin')).status,403);
        assert.equal((await request('/api/staking-provider/admin','PUT',input())).status,403);
      }
      assert.equal(config,null);
    });
    await t.test('demo, impersonation and stale database privileges are denied',async()=>{
      const trusted={id:'root',role:'super_admin',profile:{}};
      for(const extra of [{actor:{}},{merchantPreview:true},{merchantContext:{}},{demoSession:true},{user:{...trusted,is_impersonating:true}},{user:{...trusted,profile:{is_demo:true}}},{user:{...trusted,demo_session:true}}]){
        reqContext={user:trusted,...extra};assert.equal((await request('/api/staking-provider/admin')).status,403);
      }
      reqContext={user:trusted};user.role='admin';assert.equal((await request('/api/staking-provider/admin')).status,403);
      user.role='super_admin';user.status='disabled';assert.equal((await request('/api/staking-provider/admin','PUT',input())).status,403);
      user.status='active';user.profile={demo_session_id:'demo'};assert.equal((await request('/api/staking-provider/admin')).status,403);user.profile={};
      assert.equal(config,null);
    });
    await t.test('a saved draft remains disabled and stale saves or failed audit leave it unchanged',async()=>{
      reqContext={user:{id:'root',role:'super_admin',profile:{}}};
      let response=await request('/api/staking-provider/admin');assert.equal(response.body.config.version,0);assert.equal(response.body.config.enabled,false);
      response=await request('/api/staking-provider/admin','PUT',input());assert.equal(response.status,200);
      assert.equal(response.body.config.version,1);assert.equal(response.body.config.status,'draft');assert.equal(response.body.config.enabled,false);assert.equal(response.body.config.pos_stake_required,false);assert.equal(audits.length,1);
      assert.equal((await request('/api/staking-provider/admin','PUT',input({provider_name:'Stale overwrite'}))).status,409);assert.equal(config.provider_name,'Future provider');
      assert.equal((await request('/api/staking-provider/admin','PUT',input({expected_version:1,enabled:true}))).status,400);
      auditFails=true;assert.equal((await request('/api/staking-provider/admin','PUT',input({expected_version:1,provider_name:'Uncommitted'}))).status,500);auditFails=false;
      assert.equal(config.version,1);assert.equal(config.provider_name,'Future provider');assert.equal(audits.length,1);
    });
    await t.test('legacy functions return retirement and generic single/bulk paths cannot restore staking',async()=>{
      for(const name of ['stakeDUC','unstakeDUC','claimStakingRewards']){const response=await request('/api/functions/'+name,'POST',{action:'prepare',amount:100});assert.equal(response.status,410);assert.equal(response.body.code,'STAKING_RETIRED');}
      for(const [path,method,body] of [
        ['/api/entities/Merchant/m','PATCH',{duc_stake_required:true}],
        ['/api/entities/Merchant','POST',{settings:{duc_stake_amount:50000}}],
        ['/api/entities/Merchant/update-many','PATCH',{criteria:{status:'active'},updates:{duc_stake_required:true}}],
        ['/api/entities/Merchant/bulk','POST',{items:[{id:'m',duc_stake_amount:50000}]}],
        ['/api/entities/MerchantSettings/m','PATCH',{duc_stake_required:true}],
        ['/api/entities/DUCVaultSettings/m','PATCH',{staking_apy:12}],
        ['/api/entities/DUCStake','POST',{amount:100}],
        ['/api/entities/DUCStake/x','DELETE',{}],
        ['/api/entities/DUCStake/filter','DELETE',{}],
        ['/api/entities/Merchant/filter','PATCH',{duc_stake_required:true}]
      ]) assert.equal((await request(path,method,body)).status,410);
      assert.equal(genericWrites,0);
      assert.equal((await request('/api/entities/Merchant/m','PATCH',{business_name:'Still editable'})).status,200);
      assert.equal((await request('/api/entities/Merchant/m','PATCH',effectiveStakingRecord('Merchant',{id:'m',business_name:'Full settings save',settings:{receipt_logo:'saved'}}))).status,200);
      assert.equal((await request('/api/entities/DUCStake/filter','POST',{criteria:{status:'active'}})).status,200);
      assert.equal(genericWrites,3);
    });
  }finally{
    pool.query=originalQuery;pool.getConnection=originalConnection;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }
});
