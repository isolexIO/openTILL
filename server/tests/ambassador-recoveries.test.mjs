import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {defaultSignupTerms,termsHash,initializeSignupTerms} from '../signup-terms.js';
import {bonusTerms,bonusVersion} from '../../shared/ambassador-bonus-terms.js';
import {activity,triggerDate,offsetPlan,projectPayable,payableForTransfer,recordRecovery,applyCredit,acceptBonusTerms,bonusSummary,saveBonusBinding,initializeRecovery} from '../ambassador-recoveries.js';

test('the exact clauses apply only to ambassador signup and are in the public terms and guide',()=>{
  for(const role of ['ambassador','merchant_owner','builder','customer']){
    const text=defaultSignupTerms(role).content;
    assert.equal(text.includes(bonusTerms),role==='ambassador');assert.ok(text.length<=8000);
  }
  assert.match(bonusTerms,/90 consecutive calendar days/);
  assert.match(bonusTerms,/12 calendar months/);
  assert.match(bonusTerms,/DUC bonus is separate/);
  assert.match(readFileSync(new URL('../../src/pages/TermsOfService.jsx',import.meta.url),'utf8'),/bonusTerms\.split/);
  assert.match(readFileSync(new URL('../../public/opentill-user-guide.md',import.meta.url),'utf8'),/Processing activity, upfront bonuses and clawbacks/);
});
test('rolling activity includes the first merchant, expires on day 90 and can restart',()=>{
  assert.equal(activity(null).eligible,false);
  assert.equal(activity('2026-01-01','2026-03-31').eligible,true);
  assert.equal(activity('2026-01-01','2026-04-01').eligible,false);
  assert.equal(activity('2026-04-01','2026-04-01').eligible,true);
  for(const date of ['2025-02-29','2026-04-02',{},'2026-03-32','invalid'])assert.throws(()=>activity(date,'2026-04-01'));
});
test('day after last payment is day one, and anniversary itself is excluded',()=>{
  const first='2026-01-01',now='2027-03-01';
  assert.equal(triggerDate(first,'cancelled','2026-12-31',now),'2026-12-31');
  assert.throws(()=>triggerDate(first,'cancelled','2027-01-01',now));
  assert.throws(()=>triggerDate(first,'inactive',first,'2026-03-31'));
  assert.equal(triggerDate(first,'inactive',first,'2026-04-01'),'2026-04-01');
  assert.throws(()=>triggerDate(first,'inactive','2026-10-03',now));
  assert.throws(()=>triggerDate(first,'cancelled','2025-12-31',now));
  assert.throws(()=>triggerDate(first,'failed_feed',first,now));
  assert.throws(()=>triggerDate('2024-02-29','cancelled','2025-02-28',now));
});
test('cent arithmetic carries deficits without ever sending a negative or zero transfer',async()=>{
  assert.deepEqual(offsetPlan(-40000,15000),{after:-25000,credit:15000,net:0});
  assert.deepEqual(offsetPlan(-25000,30000),{after:0,credit:25000,net:5000});
  assert.deepEqual(offsetPlan(0,1),{after:0,credit:0,net:1});
  for(const [b,g] of [[1,10],[0,0],[-1,0.1],[-1,Number.MAX_SAFE_INTEGER+1]])assert.throws(()=>offsetPlan(b,g));
  const p={id:'a',ambassador_id:'x',amount_cents:30000,kind:'north_residual'};
  const e={reason:'residual',delta_cents:25000,balance_cents:0,payout_id:'a',ambassador_id:'x'};
  const db={query:async()=>[[e]]};
  assert.equal((await payableForTransfer(db,p)).amount_cents,5000);
  assert.equal(p.amount_cents,30000);
  assert.equal((await payableForTransfer(db,{...p,kind:'platform_commission'})).amount_cents,30000);
  assert.throws(()=>projectPayable(p,{...e,ambassador_id:'other'}));
  e.delta_cents=30000;await assert.rejects(payableForTransfer(db,p));
  e.delta_cents++;await assert.rejects(payableForTransfer(db,p));
});
test('recovery only for the original paid bonus and authorized administrator with dated evidence',async()=>{
  const actor={id:'r',role:'super_admin',status:'active'},a={id:'a',user_id:'owner',status:'active'};
  const body={confirmed:true,confirm_cents:'40000',ambassador_id:'a',payout_id:'p',statement_ref:'ref',notice_ref:'notice',reason:'cancelled',reported_on:'2026-06-02'};
  const valid={amount_cents:40000,amount_units:'400000000',signature:'fixture',transfer_id:'fixture',started:'2026-01-01'};
  let row=valid,writes=0;
  const db={async query(sql){
    if(sql.includes('FROM users'))return [[actor]];
    if(sql.includes('FROM entity_records'))return [[{id:a.id,record_json:a}]];
    if(sql.includes('SELECT balance_cents'))return [[]];
    if(sql.includes('FROM ambassador_processing_bonuses')){
      assert.match(sql,/p.status='usdc_paid'/);assert.match(sql,/p.kind='north_bonus'/);assert.match(sql,/t.status='paid'/);
      return [row?[row]:[]];
    }
    if(sql.includes('INSERT INTO ambassador_residual_ledger')){writes++;return [{}];}
    if(sql.includes('INSERT INTO audit_logs'))return [{}];
    throw Error('Unexpected query');
  }};
  const post=(patch={},context={})=>recordRecovery(db,{user:actor,body:{...body,...patch},...context},a,'2026-07-01');
  for(const context of [{user:{role:'ambassador'}},{merchantPreview:true},{actor:{}},{demoSession:true}])await assert.rejects(post({},context));
  for(const patch of [{confirmed:false},{confirm_cents:1},{ambassador_id:'other'},{notice_ref:''},{statement_ref:''}])await assert.rejects(post(patch));
  for(row of [null,{...valid,amount_units:'300000000'},{...valid,signature:'different'}])await assert.rejects(post());
  assert.equal(writes,0);row=valid;assert.equal((await post()).balance_cents,-40000);assert.equal(writes,1);
});
