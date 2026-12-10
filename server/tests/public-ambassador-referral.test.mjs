import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import pool from '../db.js';
import {publicAmbassadorReferral} from '../public-ambassador-referral.js';

after(()=>pool.end());
const fixture=()=>[
  {entity_name:'Ambassador',id:'amb-a',record_json:{id:'spoofed-id',name:'Acme support',business_name:'Acme',slug:'acme',legacy_dealer_id:'legacy-a',referral_code:'JOINACME',status:'active',logo_url:'https://example.com/logo.png',contact_email:'support@example.com',contact_phone:'+1 555 0100',domain:'example.com',primary_color:'#00aabb',secondary_color:'#ddeeff',owner_email:'private@example.com',owner_name:'Private owner',wallet_address:'private-wallet',north_agent_id:'private-agent',internal_notes:'private notes',api_key:'private-key'}},
  {entity_name:'Ambassador',id:'amb-b',record_json:{name:'Beta',slug:'beta',referral_code:'JOINBETA',status:'active'}},
  {entity_name:'Merchant',id:'merchant-a',record_json:{referral_code:'MERCHANT',status:'active'}},
  {entity_name:'Customer',id:'customer-a',record_json:{referral_code:'CUSTOMER',status:'active'}}
];
function database(records=fixture(),onRead){
  return {query:async(sql,values=[])=>{
    assert.match(sql,/^SELECT /,'Public lookup must not mutate records');
    if(sql.includes("AND id=? LIMIT 1")){
      const found=records.filter(r=>r.entity_name==='Ambassador'&&r.id===values[0]);
      return [onRead?found.map(onRead):found];
    }
    if(sql.startsWith('SELECT entity_name,id,record_json'))return [records.filter(r=>String(r.record_json.referral_code||'').toLowerCase()===values[0].toLowerCase())];
    if(sql==="SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador'")return [records.filter(r=>r.entity_name==='Ambassador')];
    throw Error('Unexpected fixture query');
  }};
}

test('public display resolves canonical IDs, legacy IDs, slugs and ambassador codes exactly as signup',async()=>{
  for(const input of [{dealer_id:'amb-a'},{referral_id:'legacy-a'},{id:'ACME'},{referral_code:'joinacme'},{dealer_id:'legacy-a',referral_code:'JOINACME'},{dealer_id:'amb-a',referral_id:'legacy-a',id:'acme'}]){
    const result=await publicAmbassadorReferral(database(),input);
    assert.equal(result.success,true);assert.equal(result.source,'ambassador');assert.equal(result.ambassador.name,'Acme support');
  }
});

test('public display returns only deliberately public branding/contact fields',async()=>{
  const result=await publicAmbassadorReferral(database(),{dealer_id:'amb-a'});
  assert.deepEqual(Object.keys(result.ambassador).sort(),['name','business_name','logo_url','contact_email','contact_phone','domain','slug','primary_color','secondary_color'].sort());
  for(const privateValue of ['private@example.com','Private owner','private-wallet','private-agent','private notes','private-key','spoofed-id'])assert.equal(JSON.stringify(result).includes(privateValue),false);
  const rows=fixture();delete rows[0].record_json.name;delete rows[0].record_json.contact_email;rows[0].record_json.primary_color={unsafe:'object'};
  const fallback=(await publicAmbassadorReferral(database(rows),{dealer_id:'amb-a'})).ambassador;
  assert.equal(fallback.name,'Acme');assert.equal(fallback.contact_email,undefined);assert.equal(fallback.primary_color,undefined);
});

test('invalid, conflicting and ambiguous referrals do not show a trusted ambassador card',async()=>{
  for(const input of [{dealer_id:'missing'},{dealer_id:'amb-a',referral_code:'JOINBETA'},{dealer_id:'amb-a',referral_code:'MERCHANT'},{dealer_id:'amb-a',referral_id:'amb-b'},{dealer_id:'spoofed-id'}])await assert.rejects(publicAmbassadorReferral(database(),input),e=>e.status===400);
  const collisions=fixture();collisions.push({entity_name:'Merchant',id:'collision',record_json:{referral_code:'JOINACME',status:'active'}});
  await assert.rejects(publicAmbassadorReferral(database(collisions),{referral_code:'JOINACME'}),e=>e.status===400);
  const ambiguous=fixture();ambiguous.push({entity_name:'Ambassador',id:'duplicate',record_json:{slug:'acme',status:'active'}});
  await assert.rejects(publicAmbassadorReferral(database(ambiguous),{dealer_id:'acme'}),e=>e.status===400);
});

test('disabled/demo ambassadors and profiles disabled during lookup are excluded',async()=>{
  for(const patch of [{status:'inactive'},{status:'suspended'},{status:'deleted'},{status:'archived'},{is_demo:true},{demo_session_id:'demo'},{is_deleted:true}]){
    const rows=fixture();Object.assign(rows[0].record_json,patch);
    await assert.rejects(publicAmbassadorReferral(database(rows),{dealer_id:'amb-a'}),e=>e.status===400);
    await assert.rejects(publicAmbassadorReferral(database(fixture(),row=>({...row,record_json:{...row.record_json,...patch}})),{dealer_id:'amb-a'}),e=>e.status===404);
  }
});

test('merchant/customer referral codes do not expose or impersonate ambassador profiles',async()=>{
  for(const [code,source] of [['MERCHANT','merchant'],['CUSTOMER','customer']])assert.deepEqual(await publicAmbassadorReferral(database(),{referral_code:code}),{success:true,ambassador:null,source});
});

test('lookup rejects malformed input without coercing objects or oversized codes',async()=>{
  const db={query:async()=>{throw Error('Invalid input reached database');}};
  for(const input of [null,[],{},'',{dealer_id:123},{dealer_id:{}},{referral_id:['amb-a']},{id:'a'.repeat(101)},{referral_code:true},{dealer_id:'   '}])await assert.rejects(publicAmbassadorReferral(db,input),e=>e.status===400);
});
