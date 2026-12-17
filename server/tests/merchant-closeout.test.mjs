import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {calendar,closeoutMerchant,summarizeDay,previewCloseout,merchantActivity} from '../merchant-closeout.js';
import {cashCents,compareDrawer,countCash} from '../../shared/closeout-cash.mjs';
import {methodRows,paymentTypes} from '../../shared/closeout-methods.mjs';

const shop={merchantId:'store',day:'2026-12-15',zone:'America/New_York',currency:'USD'};
const base={merchant_id:'store',payment_status:'paid',status:'completed',total:10.23,payment_method:'cash',created_date:'2026-12-15T05:00:00Z'};
const order=patch=>({...base,...patch});
const summary=(rows,ctx={})=>summarizeDay(rows.map(order),{...shop,...ctx});
const owner={id:'u',role:'merchant_owner',status:'active',profile:JSON.stringify({merchant_id:'store'})};
const request={user:owner,body:{merchant_id:'store'}};
const adminView={method:'GET',merchantPreview:true,user:{...owner,role:'merchant_admin',merchant_id:'store',is_impersonating:true},
  actor:{id:'u',role:'super_admin'},query:{merchant_id:'store'},merchantContext:{merchant_id:'store',is_demo:true,session_id:'sample',mode:'full'}};

test('the preview endpoint rejects forged sessions, other merchants and writes before reading any data',async()=>{
  for(const patch of [{method:'POST'},{user:owner},{actor:null},{actor:{id:'wrong',role:'root_admin'}},
    {actor:{id:'u',role:'merchant_admin'}},{query:{merchant_id:'other'}},{query:{merchant_id:'store',action:'save'}},
    {merchantContext:{...adminView.merchantContext,session_id:null}},{merchantContext:{...adminView.merchantContext,merchant_id:'other'}}])
    await assert.rejects(previewCloseout(null,{...adminView,...patch}),{status:403});
  assert.throws(()=>closeoutMerchant({...adminView,body:request.body}),{status:403});
});
test('only completed demo checkouts in the selected session contribute to practice totals',()=>{
  const simulated={is_demo:true,demo_session_id:'sample',payment_status:'simulated',payment_details:{simulated:true}};
  const rows=[simulated,{...simulated,demo_session_id:'other'},{...simulated,merchant_id:'other'},{...simulated,status:'preview'},
    {...simulated,status:'cancelled'},{...simulated,payment_status:'unpaid'},{...simulated,status:'payment_in_progress'},{}];
  assert.equal(summary(rows,{demoSession:'sample'}).net,1023);
  assert.equal(summary(rows.slice(0,-1)).net,0);
});

test('only direct active owners and merchant admins in the signed-in business can close',()=>{
  assert.equal(closeoutMerchant(request),'store');
  assert.equal(closeoutMerchant({...request,user:{...owner,role:'merchant_admin'}}),'store');
  for(const patch of [{merchantPreview:true},{actor:{}},{demoSession:{}},{merchantContext:{}},{body:{merchant_id:'Store'}},{user:null}])
    assert.throws(()=>closeoutMerchant({...request,...patch}),{status:403});
  for(const patch of [{is_impersonating:true},{status:'disabled'},{role:'staff',permissions:['view_reports']},{role:'super_admin'},{role:'customer'},{demo_session:true},{profile:{merchant_id:'store',is_demo:true}}])
    assert.throws(()=>closeoutMerchant({...request,user:{...owner,...patch}}),{status:403});
});
test('all stations, split tenders, inclusive tax/tips and cash net of change are counted once',()=>{
  const s=summary([{station_id:'a',tax_amount:1,discount_amount:1.5,tip_amount:2,payment_details:{cash_received:20,change_due:9.77}},
    {payment_method:'split',payment_details:{split_payment:{cash:0.23,ebt:10}}},
    {station_id:'b',payment_method:'card',total:12.34},{payment_method:'solana_pay',total:9.81},
    {payment_method:'paypal',total:1},{payment_method:'wallet',total:1},{payment_method:'new_type',total:0.1}]);
  assert.equal(s.sales,7);assert.equal(s.net,4471);assert.equal(s.tax,100);assert.equal(s.tips,200);assert.equal(s.discounts,150);
  assert.deepEqual(Object.fromEntries(Object.keys(paymentTypes).map(k=>[k,s.tenders[k]])),
    {cash:1046,card:1234,credit_card:0,debit_card:0,ebt:1000,solana:981,other:10,wallet:100,paypal:100,moonpay:0,online:0});
  assert.equal(summary(Array.from({length:1005},()=>({total:0.01}))).paid,1005);
});
test('only recorded payments count, with no cross-merchant, simulated, void, preview or draft leakage',()=>{
  const s=summary([{merchant_id:'Store'},{is_demo:true},{demo_session_id:'session'},{payment_details:{simulated:true}},
    ...['simulated','failed','unpaid','pending',undefined].map(payment_status=>({payment_status})),
    ...['cancelled','voided','void','draft','preview','failed'].map(status=>({status})),
    {status:'ready_for_payment',payment_status:'unpaid'},{status:'pending',payment_status:'paid'}]);
  assert.equal(s.open,1);assert.equal(s.sales,1);assert.equal(s.paid,1023);
});
test('payment and return events belong to their own local days, including partial and split returns',()=>{
  const rows=[{payment_status:'partially_refunded',refunded_amount:3.14,refunded_at:'2026-12-16T06:00:00Z'},
    {payment_status:'reversed',payment_method:'split',payment_details:{split_payment:{cash:4,ebt:6.23}},reversed_at:'2026-12-16T05:00:00Z'},
    {payment_status:'refunded',payment_method:'card',refunded_at:'2026-12-16T04:59:59Z'}];
  const first=summary(rows),second=summary(rows,{day:'2026-12-16'});
  assert.equal(first.sales,3);assert.equal(first.refunds,1);assert.equal(first.net,2046);
  assert.equal(second.sales,0);assert.equal(second.refunds,2);assert.equal(second.net,-1337);
  assert.equal(second.tenders.cash,-714);assert.equal(second.tenders.ebt,-623);
});
test('business date follows posted time at midnight and both DST boundaries',()=>{
  assert.equal(summary([{paid_at:'2026-12-15T04:59:59Z'},{paid_at:'2026-12-16T05:00:00Z'}]).sales,0);
  assert.equal(summary([{paid_at:'2026-12-16T04:59:59Z'}]).sales,1);
  const day=calendar(shop.zone);
  assert.equal(day('2026-03-08T05:00:00Z'),'2026-03-08');assert.equal(day('2026-03-09T04:00:00Z'),'2026-03-09');
  assert.equal(day('2026-11-01T05:30:00Z'),day('2026-11-01T06:30:00Z'));
  assert.equal(day('2026-11-02T04:59:00Z'),'2026-11-01');
  assert.throws(()=>calendar('Not/AZone'),{status:400});
});
test('ambiguous amounts, currency mismatches and invalid returns require review',()=>{
  const s=summary([{currency:'EUR'},{total:null},{total:1.234},{total:-5},{payment_method:'split'},
    {payment_method:'split',payment_details:{split_payment:{cash:2,card:1}}},
    {payment_status:'refunded'},{payment_status:'partially_refunded',refunded_at:base.created_date},
    {payment_status:'partially_refunded',refunded_at:base.created_date,refunded_amount:99}]);
  assert.equal(s.issues,9);assert.equal(s.net,0);
  assert.equal(summary([{currency:'EUR',total:7.49}],{currency:'EUR'}).net,749);
});
test('counted drawer reconciles in cents and rejects missing, negative or imprecise cash',()=>{
  assert.deepEqual(compareDrawer(24000,{opening:'100',added:'0',removed:'50',counted:'285,00'}),
    {opening:10000,added:0,removed:5000,expected:29000,counted:28500,difference:-500});
  assert.equal(compareDrawer(-50,{opening:'2',counted:'2.50'}).difference,100);
  assert.equal(compareDrawer(500,{opening:'0',counted:'5'}).difference,0);
  assert.equal(compareDrawer(-10,{opening:'0',counted:'0'}),null);
  for(const v of [null,'-1','',1,'1.999',' ','1e9','0x11','00000000000000'])assert.equal(cashCents(v),null);
});
test('activity includes split receipts, refunds, reversals and excluded values even at zero net',()=>{
  const rows=[
    {payment_method:'split',payment_details:{split_payment:{cash:4,card:6.23}},surcharge_amount:0.23,
      payment_status:'reversed',reversed_at:base.created_date},
    {status:'held',payment_status:'pending'},
    {status:'voided',created_date:'2026-12-13',voided_at:base.created_date},
    {status:'cancelled',total:100,currency:'EUR'},{status:'failed',total:15},
    {status:'failed',total:90,is_demo:true},{status:'draft',total:90},
    {status:'failed',merchant_id:'x'},{status:'cancelled',cancelled_at:'2026-12-16T13:00:00Z'}
  ];
  const {net,activity:a}=summary(rows);
  assert.equal(net,0);assert.equal(a.reversals,1);assert.equal(a.reversed,1023);
  assert.equal(a.splits,1);assert.equal(a.splitPaid,1023);assert.equal(a.surcharges,23);
  assert.deepEqual(a.byMethod.cash,{sales:1,paid:400,refunds:1,returned:400});
  assert.deepEqual(a.byMethod.card,{sales:1,paid:623,refunds:1,returned:623});
  assert.deepEqual(a.excluded.open,{count:1,amount:1023,unknown:0});
  assert.deepEqual(a.excluded.cancelled,{count:1,amount:0,unknown:1});
  assert.deepEqual(a.excluded.void,{count:1,amount:1023,unknown:0});
  assert.deepEqual(a.excluded.failed,{count:1,amount:1500,unknown:0});
});
test('cross-channel report never folds invoice or online cash into POS and ignores kitchen and payment copies',()=>{
  const online=order({entity:'OnlineOrder',id:'web1',paid_at:base.created_date,delivery_fee:2});
  const invoice=order({entity:'Invoice',id:'i',status:'paid',payment_status:undefined,payment_method:undefined,
    north_reference:'per-payment',amount:25,paid_at:base.created_date});
  const rows=[
    order({entity:'Order',id:'a',online_order_id:'web2',transaction_id:'payment1'}),
    order({entity:'Order',id:'b',status:'pending',payment_status:'unpaid',online_order_id:'web1'}),
    online,invoice,{...invoice,id:'twin',transaction_id:'payment1'},
    {...online,id:'web2',payment_status:'reversed',reversed_at:'2026-12-16T09:00:00Z'},
    {...online,id:'demo',is_demo:true},{...invoice,id:'x',merchant_id:'other'},
    {...invoice,id:'no-date',paid_at:undefined,north_reference:undefined},{...online,id:'foreign',currency:'EUR'},
    {...invoice,id:'subscription',invoice_type:'subscription_plan_change',north_reference:undefined},
    {...online,id:'test',payment_details:{no_funds_moved:true}},{...online,id:'trial',environment:'sandbox'},
  ];
  const result=merchantActivity(rows,shop);
  assert.deepEqual(result,merchantActivity(rows.toReversed(),shop));
  assert.equal(result.net,1023);assert.equal(result.tenders.cash,1023);assert.equal(result.open,0);
  assert.equal(result.linked,2);assert.equal(result.online.paid,1023);assert.equal(result.online.activity.delivery,200);
  assert.equal(result.invoices.paid,2500);assert.equal(result.invoices.issues,1);assert.equal(result.online.issues,1);
  assert.equal(result.invoices.tenders.card,2500);
  assert.equal(merchantActivity(rows,{...shop,day:'2026-12-16'}).online.net,-1023);
  const reversed=merchantActivity([{...invoice,status:'void',payment_status:'reversed',reversed_at:base.created_date}],shop);
  assert.equal(reversed.invoices.paid,2500);assert.equal(reversed.invoices.returned,2500);assert.equal(reversed.invoices.net,0);
});
test('server calculates bill and coin totals, distinguishes dollar coins and validates the selected mode',()=>{
  const bill={kind:'bill',value:100,quantity:2},coin={kind:'coin',value:100,quantity:1};
  const rows=[coin,bill,{kind:'coin',value:25,quantity:3}];
  const result=compareDrawer(375,{opening:'0',breakdown:rows});
  assert.equal(result.counted,375);assert.equal(result.difference,0);
  assert.deepEqual(result.breakdown,[bill,coin,rows[2]]);
  assert.equal(compareDrawer(375,{opening:'0',counted:'1',breakdown:rows}),null);
  assert.deepEqual(countCash([{...bill,quantity:0}],'USD'),{counted:0,breakdown:[]});
  assert.equal(countCash([{...coin,value:200}],'EUR').counted,200);
  for(const invalid of [null,[],{},[null],[coin,coin],[{...coin,value:200}],[{...bill,kind:'cash'}],
    ...[1.1,'1',-1,1000000,null,NaN].map(quantity=>[{...bill,quantity}])])
    assert.equal(countCash(invalid,'USD'),null);
  assert.equal(countCash([{...coin,value:999999999999,quantity:2}],'EUR'),null);
});
test('all payment types show zero days, credit and debit, hosted checkouts and split allocations exactly once',()=>{
  const empty=summary([]);
  assert.deepEqual(methodRows(empty),Object.entries(paymentTypes));
  for(const [key] of methodRows(empty))assert.equal(empty.tenders[key],0);
  const s=summary([
    {payment_method:'credit_card'},{payment_method:'card',payment_details:{funding:'debit'}},
    {payment_method:'card',payment_provider:'paypal'},{payment_method:'card',payment_details:{provider:'moonpay_commerce'}},
    {payment_method:'split',payment_details:{split_payment:{cash:2,ebt:5,debit_card:3.23}}},
    {payment_method:'online'},{payment_method:'card'},{payment_method:'__proto__'},
    {payment_method:'gift_card',payment_status:'refunded',refunded_at:base.created_date},
    {payment_method:'check',payment_status:'refunded',paid_at:'2026-12-10T12:00:00Z',refunded_at:base.created_date}
  ]);
  assert.deepEqual([s.tenders.credit_card,s.tenders.debit_card,s.tenders.card,s.tenders.paypal,s.tenders.moonpay,s.tenders.online,s.tenders.other],
    [1023,1346,1023,1023,1023,1023,1023]);
  assert.equal(s.tenders.cash,200);assert.equal(s.tenders.ebt,500);assert.equal(s.tenders.gift_card,0);assert.equal(s.tenders.check,-1023);
  assert.equal(methodRows(s).length,Object.keys(paymentTypes).length+2);
  for(const key of ['paid','returned'])assert.equal(methodRows(s).reduce((n,[k])=>n+s.activity.byMethod[k][key],0),s[key]);
  assert.equal(methodRows(s).reduce((n,[k])=>n+s.tenders[k],0),s.net);
  const historical=methodRows({tenders:{cash:250,card:123}});
  assert.ok(historical.some(([k,n])=>k==='card'&&n==='Cards (combined)'));
  assert.ok(!historical.some(([k])=>k==='credit_card'));
});
test('closeout guide is available in the public download and merchant UI',()=>{
  const guide=readFileSync(new URL('../../public/opentill-user-guide.md',import.meta.url),'utf8');
  const ui=readFileSync(new URL('../../src/components/reports/DayCloseout.jsx',import.meta.url),'utf8');
  for(const phrase of ['Opening cash','Save closeout','Update closeout','Cash added or removed','End of day','Enter total','Bills & coins']){
    assert.ok(guide.includes(phrase));assert.ok(ui.includes(phrase));
  }
  const report=readFileSync(new URL('../../src/components/reports/CloseoutActivity.jsx',import.meta.url),'utf8');
  for(const phrase of ['Activity report','Print activity report','View report'])assert.ok(report.includes(phrase)&&guide.includes(phrase));
});
