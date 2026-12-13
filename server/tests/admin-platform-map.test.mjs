import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMapSubjects,mapSnapshot,createAdminPlatformMapService,MAP_USERS_SQL,MAP_ENTITIES_SQL,MAP_LOCATIONS_SQL} from '../admin-platform-map.js';
import {mapCities,mapPlace,recordedMapPlace,searchMapCities} from '../admin-map-geography.js';
import {signupLocation,saveSignupLocation} from '../signup-location.js';

const admin={id:'admin-1',role:'super_admin',status:'active',profile:{}};
const req=body=>({user:admin,body,ip:'127.0.0.1'});
const user=(id,role='customer',data={})=>({id,name:'Private account '+id,role,status:'active',data});
const record=(entity_name,id,data={})=>({entity_name,id,data});
const toledo=mapCities.find(city=>city.country==='US'&&city.name==='Toledo'&&city.region==='Ohio');
assert.ok(toledo,'The shipped public reference includes Toledo, Ohio');
function database({users=[user('customer-1')],records=[],locations=[],failAudit=false}={}){
  let stored=structuredClone(locations),before,logs=[];const calls=[];
  return {calls,get stored(){return stored;},get logs(){return logs;},getConnection:async function(){return this;},release(){},async beginTransaction(){before=structuredClone(stored);},async commit(){before=null;},async rollback(){if(before)stored=before;},
    async query(query,args=[]){const sql=typeof query==='string'?query:query.sql;calls.push({sql,args});
      if(sql===MAP_USERS_SQL)return [args[0]?[]:structuredClone(users)];
      if(sql===MAP_ENTITIES_SQL)return [args[2]?[]:structuredClone(records)];
      if(sql===MAP_LOCATIONS_SQL)return [args[0]?[]:structuredClone(stored)];
      if(sql.startsWith('SELECT id,status,JSON_OBJECT'))return [users.filter(value=>value.id===args[0])];
      if(sql.startsWith('SELECT id,JSON_OBJECT'))return [records.filter(value=>value.entity_name===args[0]&&value.id===args[1])];
      if(sql.startsWith("SELECT record_json FROM entity_records WHERE entity_name='AdminMapLocation'"))return [stored.filter(value=>value.id===args[0])];
      if(sql.startsWith('INSERT INTO entity_records')){assert.equal(args[0],'AdminMapLocation');assert.ok(!stored.some(row=>row.id===args[1]));stored.push({id:args[1],record_json:JSON.parse(args[2])});return [{affectedRows:1}];}
      if(sql.startsWith('UPDATE entity_records')){assert.match(sql,/WHERE entity_name='AdminMapLocation'/);const i=stored.findIndex(row=>row.id===args[1]);assert.ok(i>=0);stored[i]={id:args[1],record_json:JSON.parse(args[0])};return [{affectedRows:1}];}
      if(sql.startsWith('INSERT INTO audit_logs')){if(failAudit)throw Error('audit unavailable');logs.push(args);return [{affectedRows:1}];}
      throw Error('Unexpected SQL '+sql);
    },
  };
}

test('map deduplicates linked accounts and directory profiles while excluding demo and disabled records',()=>{
  const users=[user('merchant','merchant_owner',{profile_merchant:'m1'}),user('customer'),user('demo','merchant_owner',{profile_merchant:'demo-m'}),{...user('inactive'),status:'disabled'},user('admin','super_admin')];
  const records=[record('Merchant','m1',{user_id:'merchant',country:'CA',city:'Toronto'}),record('Customer','c1',{user_id:'customer',country:'US'}),record('Customer','c2',{user_id:'customer',country:'US'}),record('Customer','unlinked',{}),record('Merchant','demo-m',{is_demo:true}),record('Customer','demo-c',{merchant_id:'demo-m',country:'US'}),record('Customer','disabled-c',{user_id:'inactive',country:'US'})];
  const subjects=buildMapSubjects(users,records),result=mapSnapshot(subjects);
  assert.equal(result.total,4);assert.equal(result.linked_accounts,3);assert.equal(result.unlinked_profiles,1);
  assert.equal(result.roles.find(role=>role.id==='customers').total,2);
  assert.equal(result.mapped,2);assert.equal(result.unknown,2);
  assert.doesNotMatch(JSON.stringify(result),/Private account|user_id|merchant_id|user:|Customer:unlinked|email|wallet|address/);
});

test('only explicit city/country reference data can create pins; raw coordinates and ambiguous geography never become precise points',()=>{
  assert.equal(recordedMapPlace({city:'Toledo',latitude:41.6528,longitude:-83.5379,geolocation_consent:true}),null);
  const city=recordedMapPlace({country:'US',city:'Toledo',state:'Ohio'});assert.equal(city.precision,'city');assert.equal(city.key,toledo.id);
  const fallback=recordedMapPlace({country:'US',city:'not-a-real-city',address:'private street'});assert.equal(fallback.precision,'country');assert.equal(fallback.country_code,'US');
  const conflict=buildMapSubjects([user('a','customer',{country:'US'})],[record('Customer','c',{user_id:'a',country:'CA'})]);
  assert.equal(mapSnapshot(conflict).mapped,0);
  assert.ok(searchMapCities('US','Toledo').some(value=>value.id===toledo.id));
  assert.equal(mapPlace('CA',toledo.id),null);
});

test('only coarse supported signup places are accepted, never coordinates or an account target',async()=>{
  assert.equal(signupLocation(undefined), null);
  assert.deepEqual(signupLocation({country:'GB'}),{country:'GB',city_id:null});
  for (const bad of ['US', {}, [], {country:'ZZ'}, {country:'CA',city_id:toledo.id},
    {country:'US',city_id:false}, {country:'US',city_id:1}, {country:'US',city_id:''},
    {country:'US',latitude:1}, {country:'US',longitude:2}, {country:'US',subject:'user:someone'}]) {
    assert.throws(()=>signupLocation(bad), {status:400});
  }
  const db=database();
  assert.equal(await saveSignupLocation(db,'user','skip',undefined),false);
  assert.equal(db.calls.length,0);
  const conflict={query:async()=>{throw Object.assign(Error(),{code:'ER_DUP_ENTRY'});}};
  assert.equal(await saveSignupLocation(conflict,'user','invited',{country:'US'}),false);
  await assert.rejects(saveSignupLocation({query:async()=>{throw Error('offline');}},'user','test',{country:'US'}),/offline/);
});

test('verified signup and PIN locations group by role, without disclosing the account in the snapshot',async()=>{
  const db=database({users:[user('a','ambassador'),user('b','builder'),user('c','merchant_owner')],
    records:[record('Customer','counter',{}),record('Merchant','shop',{user_id:'c',country:'US'})]});
  const service=createAdminPlatformMapService({db});
  for (const id of ['a','b']) await saveSignupLocation(db,'user',id,{country:'US',city_id:toledo.id});
  await saveSignupLocation(db,'Customer','counter',{country:'US',city_id:toledo.id});
  await saveSignupLocation(db,'user','c',{country:'CA'});
  const result=await service.snapshot(req({}));
  assert.equal(result.total,4);
  assert.equal(result.mapped,4);
  assert.deepEqual(result.markers.find(m=>m.key===toledo.id).roles,{ambassadors:1,builders:1,customers:1});
  assert.deepEqual(result.markers.find(m=>m.key==='country-CA').roles,{merchants:1});
  assert.doesNotMatch(JSON.stringify(result),/Private account|user:|Customer:|signup/);
  const account=(await service.accounts(req({query:'Private account a'}))).items[0];
  assert.equal(account.source,'signup');
  assert.equal(account.version,1);
  await service.saveLocation(req({subject:account.key,expected_version:1,country:null,city_id:null}));
  assert.equal((await service.snapshot(req({}))).unknown,1);
});

test('a verified portal link deduplicates the customer and retains the pre-link location and subsequent admin decisions',async()=>{
  const users=[user('wallet')],customer={...record('Customer','pin',{merchant_id:'m1'}),portal_user:'wallet',portal_merchant:'m1'};
  const db=database({users,records:[customer]}),service=createAdminPlatformMapService({db});
  await saveSignupLocation(db,'Customer','pin',{country:'US',city_id:toledo.id});
  const map=await service.snapshot(req({}));
  assert.equal(map.total,1);assert.equal(map.linked_accounts,1);
  assert.equal(map.markers[0].city,'Toledo');
  const [entry]=(await service.accounts(req({query:''}))).items;
  assert.equal(entry.key,'user:wallet');assert.equal(entry.source,'signup');assert.equal(entry.version,0);
  await service.saveLocation(req({subject:entry.key,country:'CA',city_id:null,expected_version:entry.version}));
  assert.equal((await service.snapshot(req({}))).markers[0].country_code,'CA');
  const mismatch=buildMapSubjects(users,[{...customer,portal_merchant:'m2'}]);
  assert.equal(mismatch.length,2);assert.ok(!mismatch[0].portalKey);
  assert.equal(buildMapSubjects([{...users[0],status:'disabled'}],[customer]).length,0);
});

test('unknown locations remain exact totals with no invented pins',async()=>{
  const db=database({users:Array.from({length:6},(_,i)=>user('u'+i))});
  const result=await createAdminPlatformMapService({db}).snapshot(req({}));
  assert.equal(result.total,6);assert.equal(result.mapped,0);assert.equal(result.unknown,6);assert.deepEqual(result.markers,[]);
  assert.equal(db.calls.length,3);assert.ok(db.calls.every(call=>call.sql.startsWith('SELECT ')));
  for(const sql of [MAP_USERS_SQL,MAP_ENTITIES_SQL])assert.doesNotMatch(sql.replace('customer_portal_wallet_links',''),/SELECT \*|email|latitude|longitude|ip_address|wallet|password|pin_hash|profile AS|record_json AS/);
  assert.match(MAP_ENTITIES_SQL,/link\.customer_id=BINARY e\.id/);
});

test('an unavailable data source never becomes a zero or partial map snapshot',async()=>{
  const db={query:async()=>{throw Error('private database detail');}};
  await assert.rejects(createAdminPlatformMapService({db}).snapshot(req({})),error=>error.status===503&&!error.message.includes('private'));
});

test('all map operations deny non-Super-Admin, inactive, demo and impersonated callers before reading data',async()=>{
  const denied=[{},...['admin','merchant_owner','customer','builder','ambassador'].map(role=>({user:{...admin,role}})),{user:{...admin,status:'disabled'}},{...req({}),merchantPreview:{}},{...req({}),actor:{}},{...req({}),merchantContext:{}},{user:{...admin,profile:{is_demo:true}}}];
  for(const request of denied)for(const name of ['snapshot','accounts','places','saveLocation']){const db=database();await assert.rejects(createAdminPlatformMapService({db})[name]({...request,body:{}}),error=>[401,403].includes(error.status));assert.equal(db.calls.length,0);}
});

test('admin location updates only its dedicated record, audits, rejects stale revisions and can mark unknown',async()=>{
  const db=database(),service=createAdminPlatformMapService({db,now:()=>Date.parse('2026-12-03T12:00:00Z')});
  const input={subject:'user:customer-1',country:'US',city_id:toledo.id,expected_version:0};
  const result=await service.saveLocation(req(input));assert.equal(result.version,1);assert.equal(db.logs.length,1);
  let map=await service.snapshot(req({}));assert.equal(map.mapped,1);assert.equal(map.markers[0].city,'Toledo');
  await assert.rejects(service.saveLocation(req(input)),{status:409});
  await service.saveLocation(req({...input,country:null,city_id:null,expected_version:1}));
  map=await service.snapshot(req({}));assert.equal(map.mapped,0);assert.equal(map.unknown,1);
  assert.ok(!db.calls.some(call=>/^(UPDATE users|INSERT INTO users|DELETE )/.test(call.sql)));
  assert.deepEqual(Object.keys(db.stored[0].record_json).sort(),['city_id','country','id','source','subject','updated_at','updated_by','version'].sort());
});

test('arbitrary GPS, roles, nonexistent targets and mismatched cities cannot be written, and audit failure rolls back',async()=>{
  const input={subject:'user:customer-1',country:'US',city_id:toledo.id,expected_version:0};
  for(const change of [{latitude:1},{longitude:2},{role:'root_admin'},{country:'CA'},{subject:'user:missing'}]){
    const db=database();await assert.rejects(createAdminPlatformMapService({db}).saveLocation(req({...input,...change})),error=>[400,404].includes(error.status));assert.equal(db.stored.length,0);
  }
  const db=database({failAudit:true});await assert.rejects(createAdminPlatformMapService({db}).saveLocation(req(input)),/audit unavailable/);assert.equal(db.stored.length,0);
});

test('private account lookup exposes only selection fields and geography choices use the shipped dataset',async()=>{
  const db=database(),service=createAdminPlatformMapService({db});
  const accounts=await service.accounts(req({query:'customer'}));assert.equal(accounts.items.length,1);
  assert.deepEqual(Object.keys(accounts.items[0]).sort(),['key','label','location','source','type','version']);
  const places=await service.places(req({country:'US',query:'Toledo'}));assert.ok(places.cities.some(city=>city.id===toledo.id));
  assert.doesNotMatch(JSON.stringify(places),/latitude|longitude|email|wallet/);
});
