// Synthetic agency binding for this isolated test process only.
process.env.NORTH_MAIN_AGENT_ID='424242';
import test from 'node:test';import assert from 'node:assert/strict';
import {matchReferral,assignedNorthAgent} from '../merchant-referral.js';
import {signupDetails,createWalletAccount} from '../wallet-signup.js';
const rows=[{id:'a',record_json:{id:'spoof',slug:'alice',status:'active'}},{id:'b',record_json:{slug:'bob',status:'active'}}];
test('canonical ID and matching referral aliases',()=>assert.equal(matchReferral(rows,{dealer_id:'a',referral_code:'Alice'}).id,'a'));
test('conflicting and unknown referrals fail',()=>{assert.throws(()=>matchReferral(rows,{dealer_id:'a',referral_code:'bob'}));assert.throws(()=>matchReferral(rows,{dealer_id:'spoof'}));});
test('inactive, demo and ambiguous referrals fail',()=>{for(const extra of [{status:'suspended'},{is_demo:true},{is_deleted:true}])assert.throws(()=>matchReferral([{id:'a',record_json:{slug:'alice',...extra}}],{referral_code:'alice'}));assert.throws(()=>matchReferral([...rows,{id:'c',record_json:{slug:'alice'}}],{referral_code:'alice'}));});
test('independent uses parent; referred never falls back',()=>{const p={parent_agent_id:'424242'};assert.equal(assignedNorthAgent({},null,p).north_agent_id,'424242');for(const account of [null,{state:'requested'},{state:'approved',north_agent_id:'2',parent_agent_id:'other',direct_residuals_confirmed:1}])assert.throws(()=>assignedNorthAgent({},rows[0],p,account));});
test('approved subagent is reserved but never falsely provider verified',()=>{const a=assignedNorthAgent({},rows[0],{parent_agent_id:'424242'},{state:'approved',north_agent_id:'22',parent_agent_id:'424242',direct_residuals_confirmed:1});assert.equal(a.north_agent_id,'22');assert.equal(a.ambassador_id,'a');assert.equal(a.provider_verified,false);});
test('wallet signed registration preserves referral inputs for all signup roles',()=>{const raw={role:'merchant_owner',name:'Test',email:'test@example.com',company:'Test shop',dealer_id:'a',referral_code:'alice'};assert.equal(signupDetails(raw).referral_code,'alice');for(const role of ['customer','builder','ambassador'])assert.equal(signupDetails({...raw,role}).dealer_id,'a');});
test('wallet merchant creation saves canonical referral in entity',async()=>{let saved;const db={query:async(sql,args)=>{if(sql.startsWith('SELECT id,record_json'))return [rows];if(sql.startsWith('SELECT'))return [[]];if(sql.startsWith('INSERT INTO entity_records'))saved=JSON.parse(args[2]);return [{}];}};await createWalletAccount(db,{role:'merchant_owner',name:'Test',email:'test@example.com',company:'Shop',referral_code:'alice'},'test-address');assert.equal(saved.ambassador_id,'a');assert.equal(saved.dealer_id,'a');});

