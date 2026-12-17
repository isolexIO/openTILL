import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import pool from '../db.js';
import {northStore} from '../north-store.js';
import {createStripeMerchantService,stripeMerchantActor} from '../stripe-merchant-payments.js';
import {verifyMerchantStripeSignature} from '../stripe-merchant-api.js';
import {assertInternationalStripeMerchant,stripeCurrency,assertStripePaymentReceipt,STRIPE_INTERNET_READERS,stripeInternetReaderSupported,stripeInternetReaderReady} from '../../shared/stripe-merchant-policy.js';
import {assertPayableSolanaTarget} from '../solana-pay-policy.js';
import {retiredStripePath} from '../stripe-retirement.js';
import {invoiceCurrencyForMerchant,invoiceSolanaSettings} from '../north-invoice-routes.js';
import {paymentInvoiceEmail} from '../../shared/payment-email-branding.js';
after(async()=>{await pool.end();await northStore.end();});

function fixture({proofError=false,staffPermissions={canApplyDiscounts:true,canOpenItems:true},legacyAccount=true,bound=true}={}){
  let records=new Map(),attempts=new Map(),bindings=new Map(),audits=[];
  const merchant={id:'m1',status:'active',country:'GB',currency:'GBP',...(legacyAccount?{stripe_connected_account_id:'acct_Merchant'}:{}),settings:{tax_rate:0,online_ordering:{enabled:true,delivery_enabled:true}}};
  const account={id:'acct_Merchant',type:'express',country:'GB',default_currency:'gbp',charges_enabled:true,payouts_enabled:true,details_submitted:true,capabilities:{card_payments:'active'},metadata:{opentill_id:'m1'}};
  const add=(entity,value)=>records.set(entity+':'+value.id,structuredClone(value));
  add('Merchant',merchant);add('Station',{id:'s1',station_id:'station1',merchant_id:'m1',is_active:true});add('Product',{id:'p1',merchant_id:'m1',name:'Coffee',price:10,is_active:true,tax_rate:0});
  if(bound)bindings.set('m1',{merchant_id:'m1',account_id:account.id,environment:'live',country:'GB',location_id:'tml_Location'});
  const provider=new Map(),requests=[],keys=new Map(),preferences={terminal:null,online:null};let pendingCurrency=false;
  async function query(sql,v=[]){
    if(sql.startsWith('SELECT')&&sql.includes('FROM entity_records')){
      let entity=v[0],id=v[1];if(sql.includes("entity_name='SolanaPaymentRequest'"))return [[]];
      if(sql.includes("entity_name='Merchant' AND id<>?"))return [[...records.values()].filter(r=>r.id!==v[0]&&[r.stripe_connected_account_id,r.stripe_account_id,r.stripe_connect_id].includes(v[1]))];
      const values=[...records.entries()].filter(([key,value])=>key.startsWith(entity+':')&&(id===undefined||value.id===id)).map(([,value])=>({id:value.id,record_json:JSON.stringify(value)}));return [values];
    }
    if(sql.startsWith('INSERT INTO entity_records')){records.set(v[0]+':'+v[1],JSON.parse(v[2]));return [{affectedRows:1}];}
    if(sql.startsWith('UPDATE entity_records')){records.set(v[1]+':'+v[2],JSON.parse(v[0]));return [{affectedRows:1}];}
    if(sql.includes('INSERT INTO audit_logs')){audits.push({action:v[1],record:v[3],details:JSON.parse(v[5])});return [{}];}
    if(sql.startsWith('SELECT')&&sql.includes('FROM stripe_merchant_accounts'))return [[...bindings.values()].filter(row=>sql.includes('account_id=? AND merchant_id<>?')?row.account_id===v[0]&&row.merchant_id!==v[1]:row.merchant_id===v[0]&&row.environment===v[1])];
    if(sql.startsWith('INSERT INTO stripe_merchant_accounts')){bindings.set(v[0],{merchant_id:v[0],environment:v[1],account_id:v[2],country:v[3],location_id:v[4]||bindings.get(v[0])?.location_id});return [{}];}
    if(sql.startsWith('UPDATE stripe_merchant_accounts')){bindings.get(v[1]).location_id=v[0];return [{affectedRows:1}];}
    if(sql.startsWith('SELECT')&&sql.includes('FROM stripe_merchant_payments')){
      if(sql.includes('status NOT IN'))return [[...attempts.values()].filter(row=>row.merchant_id===v[0]&&!['paid','cancelled'].includes(row.status))];
      return [[...attempts.values()].filter(row=>sql.includes("target_type='order'")?row.target_type==='order'&&row.target_id===v[0]:sql.includes('target_type=?')?row.target_type===v[0]&&row.target_id===v[1]:row.id===v[0])];
    }
    if(sql.startsWith('INSERT INTO stripe_merchant_payments')){const [id,merchant_id,target_type,target_id,account_id,environment,currency,amount_cents,request_hash]=v;attempts.set(id,{id,merchant_id,target_type,target_id,account_id,environment,currency,amount_cents,request_hash,status:'prepared',created_at:new Date()});return [{}];}
    if(sql.startsWith('UPDATE stripe_merchant_payments SET amount_cents=')){
      const row=attempts.get(v[1]);row.amount_cents=v[0];row.status='confirming';return [{affectedRows:1}];
    }
    if(sql.startsWith('UPDATE stripe_merchant_payments')){
      const id=sql.includes('checkout_session_id=?,checkout_url=?')?v[2]:sql.includes('reader_id=?,status=?,reader_attempt=?')?v[3]:sql.includes("status='cancelled'")?v[0]:v[1],row=attempts.get(id);if(!row)throw Error('Missing attempt');
      if(sql.includes('checkout_session_id=?,checkout_url=?'))Object.assign(row,{checkout_session_id:v[0],checkout_url:v[1]});
      else if(sql.includes('reader_id=?,status=?,reader_attempt=?'))Object.assign(row,{reader_id:v[0],status:v[1],reader_attempt:v[2]});
      else if(sql.includes("status='cancelled'"))row.status='cancelled';
      else {row.payment_intent_id=v[0];if(sql.includes("status='paid'"))row.status='paid';}
      return [{affectedRows:1}];
    }
    if(sql.includes('INSERT IGNORE INTO stripe_merchant_events'))return [{}];
    if(sql.startsWith('SELECT')&&sql.includes('FROM card_terminal_preferences'))return [preferences.terminal?[preferences.terminal]:[]];
    if(sql.startsWith('SELECT')&&sql.includes('FROM moonpay_commerce_configs'))return [preferences.online?[preferences.online]:[]];
    if(/^(UPDATE|INSERT INTO) card_terminal_preferences/.test(sql)){preferences.terminal={provider:'stripe',version:Number(preferences.terminal?.version||0)+1};return [{affectedRows:1}];}
    if(/^(UPDATE|INSERT INTO) moonpay_commerce_configs/.test(sql)){preferences.online={preferred_card_provider:'stripe',version:Number(preferences.online?.version||0)+1};return [{affectedRows:1}];}
    if(sql.includes('paypal_payment_attempts')||sql.includes('moonpay_commerce_attempts')||sql.includes('north_payment_attempts')||sql.includes('north_recurring_agreements'))return [pendingCurrency&&sql.includes('merchant_id=?')?[{id:'pending-other-provider'}]:[]];
    throw Error('Unexpected query: '+sql);
  }
  const db={query,getConnection:async()=>{let before;return {query,beginTransaction:async()=>{before=structuredClone({records,attempts,bindings,audits});},commit:async()=>{},rollback:async()=>{({records,attempts,bindings,audits}=before);},release:()=>{}};}};
  async function api(path,options={}){
    requests.push({path,...options});
    if(path==='accounts'&&options.method==='POST'){
      if(!keys.has(options.key)){
        const p=options.params;
        Object.assign(account,{type:p.type,country:p.country,details_submitted:false,charges_enabled:false,payouts_enabled:false,capabilities:{card_payments:'pending'},metadata:{opentill_id:p['metadata[opentill_id]'],opentill_entity:p['metadata[opentill_entity]']}});
        keys.set(options.key,account.id);
      }
      return structuredClone(account);
    }
    if(path==='accounts/acct_Merchant')return structuredClone(account);
    if(path.startsWith('country_specs/'))return {supported_payment_currencies:['gbp','eur','usd']};
    if(path==='account_links')return {url:'https://connect.stripe.com/setup/example'};
    if(path.startsWith('terminal/readers?'))return {data:[{id:'tmr_Reader',status:provider.get('readerStatus')||'online',location:provider.get('readerLocation')||'tml_Location',device_type:provider.get('readerType')||'bbpos_wisepos_e',label:'Counter'}]};
    if(path==='terminal/readers/tmr_Reader')return {id:'tmr_Reader',status:provider.get('readerStatus')||'online',location:provider.get('readerLocation')||'tml_Location',device_type:provider.get('readerType')||'bbpos_wisepos_e',action:provider.get('readerAction')};
    if(path==='payment_intents'){
      if(keys.has(options.key))return structuredClone(provider.get(keys.get(options.key)));
      const p=options.params,id='pi_Payment';const payment={id,status:'requires_payment_method',amount:Number(p.amount),amount_received:0,currency:p.currency,livemode:true,metadata:{opentill_payment_id:p['metadata[opentill_payment_id]'],merchant_id:p['metadata[merchant_id]'],target_id:p['metadata[target_id]']}};provider.set(id,payment);keys.set(options.key,id);return structuredClone(payment);
    }
    if(path==='payment_intents/pi_Payment?expand%5B%5D=payment_method')return structuredClone(provider.get('pi_Payment'));
    if(path==='payment_intents/pi_Payment'){
      const intent=provider.get('pi_Payment');
      if(options.method==='POST'){
        assert.equal(options.surchargePreview,true);
        assert.equal(options.params['amount_details[surcharge][enforce_validation]'],'enabled');
        intent.amount=Number(options.params.amount);
        intent.amount_details.surcharge.amount=Number(options.params['amount_details[surcharge][amount]']);
      }
      return structuredClone(intent);
    }
    if(path.endsWith('/collect_payment_method')||path.endsWith('/confirm_payment_intent')){
      assert.equal(options.surchargePreview,true);
      return {id:'tmr_Reader',action:{status:'in_progress'}};
    }
    if(path.endsWith('/process_payment_intent')||path.endsWith('/cancel_action'))return {id:'tmr_Reader',action:{status:'in_progress'}};
    if(path==='payment_intents/pi_Payment/cancel'){provider.get('pi_Payment').status='canceled';return structuredClone(provider.get('pi_Payment'));}
    if(path==='checkout/sessions'){const p=options.params;provider.set('cs_Session',{id:'cs_Session',status:'open',payment_status:'unpaid',amount_total:Number(p['line_items[0][price_data][unit_amount]']),currency:p['line_items[0][price_data][currency]'],metadata:{opentill_payment_id:p['metadata[opentill_payment_id]']}});return {id:'cs_Session',url:'https://checkout.stripe.com/c/pay/cs_Session'};}
    if(path==='checkout/sessions/cs_Session')return structuredClone(provider.get('cs_Session'));
    throw Error('Unexpected Stripe API request '+path);
  }
  const service=createStripeMerchantService({db,api,environment:()=> 'live',processingRates:async()=>({configured:true,platform_fee_percent:0.8,source:'stripe_connect_pricing',verified_at:'2026-12-09T21:46:53Z',scope:'default',processing_rate_percent:null,processing_flat_fee:null,currency:null}),gateway:async()=>{},gateways:async()=>({gateways:[{id:'stripe',enabled:true}]}),paymentAvailable:async()=>{},chipAccess:async()=>assert.fail('PAY must not check Chip ownership'),staffProof:async()=>{if(proofError)throw Object.assign(Error('Staff PIN proof required'),{status:403});return {employeeId:'employee1',stationId:'s1',...staffPermissions};}});
  const req=extra=>({user:{id:'u1',role:'merchant_owner',status:'active',merchant_id:'m1',profile:{}},body:{merchant_id:'m1',...extra},ip:'test'});
  const cart={items:[{product_id:'p1',quantity:1,unit_price:0.01}],total:10};
  return {service,req,cart,account,add,requests,provider,preferences,records:()=>records,bindings:()=>bindings,attempts:()=>attempts,audits:()=>audits,setPending:()=>{pendingCurrency=true;}};
}
const withWebhook=async work=>{const before=process.env.STRIPE_CONNECT_WEBHOOK_SECRET;process.env.STRIPE_CONNECT_WEBHOOK_SECRET='test-webhook-secret';try{await work();}finally{if(before===undefined)delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;else process.env.STRIPE_CONNECT_WEBHOOK_SECRET=before;}};

test('legal country, matching Stripe account and explicit supported catalog currency are mandatory, including US',()=>{
  const m={id:'m1',status:'active',country:'GB',currency:'GBP'};
  assert.equal(assertInternationalStripeMerchant(m,{country:'GB'}),'GB');
  for(const country of ['US','USA','United States'])assert.equal(assertInternationalStripeMerchant({...m,country},{country:'US'}),'US');
  assert.throws(()=>assertInternationalStripeMerchant({...m,country:''}));
  assert.throws(()=>assertInternationalStripeMerchant(m,{country:'CA'}));
  assert.throws(()=>assertInternationalStripeMerchant(m,{country:'GB',metadata:{opentill_id:'m2'}}));
  assert.throws(()=>stripeCurrency({...m,currency:undefined},{default_currency:'gbp'}));
  assert.throws(()=>stripeCurrency({...m,currency:'JPY'}));
  assert.equal(stripeCurrency(m),'gbp');
});

test('US merchant status, onboarding, POS preparation and exact receipt verification work with US Stripe account',()=>withWebhook(async()=>{
 const f=fixture();f.add('Merchant',{...f.records().get('Merchant:m1'),country:'US',currency:'USD'});Object.assign(f.account,{country:'US',default_currency:'usd'});
 const status=await f.service.status(f.req());assert.equal(status.eligible,true);assert.equal(status.ready,true);assert.equal(status.currency,'usd');
 assert.equal(status.chip_required,false);assert.equal(Object.hasOwn(status,'chip_active'),false);
 assert.match((await f.service.onboarding(f.req())).url,/connect.stripe.com/);
 const prepared=await f.service.preparePOS(f.req({station_id:'station1',checkout_key:'8'.repeat(64),order_data:f.cart}));assert.equal(prepared.order.currency,'USD');
 const started=await f.service.startTerminal(f.req({order_id:prepared.order.id,reader_id:'tmr_Reader'}));assert.equal(started.paid,false);
 const payment=f.provider.get('pi_Payment');payment.status='succeeded';payment.amount_received=1000;
 assert.equal((await f.service.paymentStatus(f.req({order_id:prepared.order.id}),'order')).paid,true);
 f.account.country='CA';await assert.rejects(f.service.status(f.req()),/country does not match/);
}));

test('only the supported physical internet readers can become POS ready at the configured location',()=>{
 assert.deepEqual(Object.keys(STRIPE_INTERNET_READERS).sort(),['bbpos_wisepos_e','stripe_s700','stripe_s710','stripe_t600']);
 for(const device_type of Object.keys(STRIPE_INTERNET_READERS))assert.equal(stripeInternetReaderReady({device_type,status:'online',location:'tml_A'},'tml_A'),true);
 for(const device_type of ['stripe_m2','bbpos_wisepad3','verifone_p400','simulated_wisepos_e','simulated_stripe_s700','unknown',''])assert.equal(stripeInternetReaderSupported({device_type}),false);
 assert.equal(stripeInternetReaderReady({device_type:'stripe_s700',status:'online',location:'tml_Other'},'tml_A'),false);
 assert.equal(stripeInternetReaderReady({device_type:'stripe_s700',status:'offline',location:'tml_A'},'tml_A'),false);
});

test('unsupported online readers are visible as unsupported, never advertise terminal readiness and cannot dispatch payment',()=>withWebhook(async()=>{
 const f=fixture();f.provider.set('readerType','stripe_m2');
 const readers=await f.service.readers(f.req());assert.equal(readers.readers[0].supported,false);assert.equal(readers.readers[0].ready,false);
 assert.equal((await f.service.publicStatus('m1')).terminal_ready,false);
 const prepared=await f.service.preparePOS(f.req({station_id:'station1',checkout_key:'7'.repeat(64),order_data:f.cart}));
 await assert.rejects(f.service.startTerminal(f.req({order_id:prepared.order.id,reader_id:'tmr_Reader'})),/supported openTILL PAY internet reader/);
 assert.equal(f.requests.some(request=>request.path==='payment_intents'||request.path.endsWith('/process_payment_intent')),false);
}));

test('status exposes owner setup permission without granting it to merchant managers',()=>withWebhook(async()=>{
 const f=fixture();assert.equal((await f.service.status(f.req())).can_manage,true);
 assert.equal((await f.service.status({...f.req(),user:{...f.req().user,role:'merchant_manager'}})).can_manage,false);
 const readers=await f.service.readers(f.req());assert.equal(readers.readers[0].supported,true);assert.equal(readers.readers[0].ready,true);
}));
test('setup and payments preserve owner scope and reject all demo/impersonation contexts',()=>{
  const f=fixture();assert.equal(stripeMerchantActor(f.req()),'m1');
  for(const patch of [{merchantPreview:true},{actor:{id:'admin'}},{merchantContext:{}},{demoSession:true}])assert.throws(()=>stripeMerchantActor({...f.req(),...patch}));
  assert.throws(()=>stripeMerchantActor({...f.req(),user:{...f.req().user,merchant_id:'m2'}}));
  assert.throws(()=>stripeMerchantActor({...f.req(),user:{...f.req().user,role:'cashier'}}));
  assert.throws(()=>stripeMerchantActor({...f.req(),user:{...f.req().user,role:'merchant_admin'}},{setup:true}));
});
test('onboarding reuses the preserved Express account and cannot add invented fees or a reader program',async()=>{
  const f=fixture(),result=await f.service.onboarding(f.req());assert.match(result.url,/connect.stripe.com/);
  assert.equal(f.requests.filter(value=>value.path==='accounts').length,0);
  assert.doesNotMatch(JSON.stringify(f.requests),/application_fee|setup_intent|reader_program|payment_method_data/);
});

test('first-time onboarding creates one owned Express account, binds it and reuses it for fresh onboarding links',async()=>{
  const f=fixture({legacyAccount:false,bound:false});
  f.add('Merchant',{...f.records().get('Merchant:m1'),owner_email:'merchant@example.test'});
  const first=await f.service.onboarding(f.req());assert.match(first.url,/^https:\/\/connect\.stripe\.com\//);
  const creation=f.requests.find(request=>request.path==='accounts');
  assert.equal(creation.method,'POST');assert.equal(creation.key,'opentill-merchant-live-m1');
  assert.deepEqual(creation.params,{type:'express',country:'GB','capabilities[card_payments][requested]':'true','capabilities[transfers][requested]':'true','metadata[opentill_entity]':'Merchant','metadata[opentill_id]':'m1',email:'merchant@example.test'});
  assert.deepEqual(f.bindings().get('m1'),{merchant_id:'m1',environment:'live',account_id:'acct_Merchant',country:'GB',location_id:undefined});
  assert.equal(f.records().get('Merchant:m1').stripe_connected_account_id,'acct_Merchant');
  assert.equal(f.records().get('Merchant:m1').stripe_account_id,'acct_Merchant');
  assert.equal(f.audits().at(-1).action,'stripe.merchant.connected');
  await f.service.onboarding(f.req());
  assert.equal(f.requests.filter(request=>request.path==='accounts').length,1);
  const links=f.requests.filter(request=>request.path==='account_links');assert.equal(links.length,2);
  for(const link of links){assert.equal(link.params.account,'acct_Merchant');assert.equal(link.params.type,'account_onboarding');assert.equal(link.params.return_url,'https://main.opentill.io/OpenTILLPayments?tab=stripe');assert.equal(link.params.refresh_url,link.params.return_url+'&refresh=1');}
  assert.doesNotMatch(JSON.stringify(f.requests),/application_fee|reader_program|payment_method_data/);
});

test('unbound legacy Stripe accounts need positive merchant ownership before use or adoption',async()=>{
  for(const metadata of [undefined,{}, {opentill_id:'m2'}, {opentill_id:'m1',opentill_entity:'Ambassador'}, {opentill_id:'m1',opentill_entity:''}]){
    const f=fixture({bound:false});f.account.metadata=metadata;
    await assert.rejects(f.service.onboarding(f.req()),/ownership is not verified|different merchant/);
    assert.equal(f.bindings().size,0);assert.equal(f.requests.some(request=>request.path==='account_links'||request.path==='accounts'),false);
    await assert.rejects(f.service.status(f.req()),/ownership is not verified|different merchant/);
  }
  for(const metadata of [{opentill_id:'m1'},{opentill_id:'m1',opentill_entity:'Merchant'}]){
    const f=fixture({bound:false});f.account.metadata=metadata;await f.service.onboarding(f.req());
    assert.equal(f.bindings().get('m1').account_id,'acct_Merchant');assert.equal(f.requests.some(request=>request.path==='accounts'),false);
  }
  const bound=fixture();bound.account.metadata={};await bound.service.onboarding(bound.req());
  assert.equal(bound.requests.some(request=>request.path==='account_links'),true);
});

test('status exposes verified platform pricing instead of legacy merchant rates and explains a missing legal country',async()=>{
  const f=fixture({legacyAccount:false,bound:false});
  f.add('Merchant',{...f.records().get('Merchant:m1'),country:'',settings:{payment_gateways:{stripe:{processing_rate_percent:0,processing_flat_fee:'0.30',platform_fee_percent:'0.5',currency:'eur',secret_key:'must-not-leak',account_id:'acct_Untrusted'}}}});
  const status=await f.service.status(f.req());assert.equal(status.eligible,false);assert.match(status.reason,/Save.*legal business country/);
  assert.deepEqual(status.processing_rates,{configured:true,platform_fee_percent:0.8,source:'stripe_connect_pricing',verified_at:'2026-12-09T21:46:53Z',scope:'default',processing_rate_percent:null,processing_flat_fee:null,currency:null});
  assert.doesNotMatch(JSON.stringify(status),/must-not-leak|acct_Untrusted|secret_key/);
  await assert.rejects(f.service.onboarding(f.req()),/legal business country/);assert.equal(f.requests.length,0);assert.equal(f.bindings().size,0);
});

test('saved display rates never add application fees or alter a reserved payment when rates change',()=>withWebhook(async()=>{
  const f=fixture(),saveRates=rate=>{const m=f.records().get('Merchant:m1');f.add('Merchant',{...m,settings:{...m.settings,payment_gateways:{stripe:rate}}});};
  saveRates({processing_rate_percent:2.9,processing_flat_fee:0.3,platform_fee_percent:0.5,currency:'GBP'});
  const order=(await f.service.preparePOS(f.req({station_id:'station1',checkout_key:'6'.repeat(64),order_data:f.cart}))).order;
  const request=f.req({order_id:order.id,reader_id:'tmr_Reader'});await f.service.startTerminal(request);
  const original=structuredClone([...f.attempts().values()][0]);
  saveRates({processing_rate_percent:9,processing_flat_fee:3,platform_fee_percent:2,currency:'GBP'});
  await f.service.startTerminal(request);
  const attempt=[...f.attempts().values()][0];assert.equal(attempt.amount_cents,original.amount_cents);assert.equal(attempt.request_hash,original.request_hash);assert.equal(attempt.payment_intent_id,original.payment_intent_id);
  assert.equal(f.requests.filter(value=>value.path==='payment_intents').length,1);
  const token='9'.repeat(64);f.add('Invoice',{id:'rates-invoice',merchant_id:'m1',pay_token:token,status:'pending',amount:12,currency:'GBP'});
  await f.service.hostedCheckout({body:{invoice_id:'rates-invoice',token}},'invoice');
  for(const providerRequest of f.requests.filter(value=>['payment_intents','checkout/sessions'].includes(value.path)))assert.ok(!Object.keys(providerRequest.params).some(key=>key.includes('application_fee')));
  assert.equal(f.requests.find(value=>value.path==='payment_intents').params.amount,'1000');
  assert.equal(f.requests.find(value=>value.path==='checkout/sessions').params['line_items[0][price_data][unit_amount]'],'1200');
}));
test('POS reprices catalog input, reserves one intent and marks paid only after exact Stripe receipt verification',()=>withWebhook(async()=>{
  const f=fixture(),key='a'.repeat(64);
  await assert.rejects(f.service.preparePOS(f.req({station_id:'station1',checkout_key:key,order_data:{...f.cart,total:0.01}})),/pricing changed/i);
  const prepared=await f.service.preparePOS(f.req({station_id:'station1',checkout_key:key,order_data:f.cart}));
  assert.equal(prepared.order.total,10);assert.equal(prepared.order.items[0].unit_price,10);assert.equal(prepared.order.currency,'GBP');
  const request=f.req({order_id:prepared.order.id,reader_id:'tmr_Reader'});
  const first=await f.service.startTerminal(request);assert.equal(first.paid,false);assert.equal(f.records().get('Order:'+prepared.order.id).payment_status,'unpaid');
  await f.service.startTerminal(request);assert.equal(f.requests.filter(value=>value.path==='payment_intents').length,1);
  const params=f.requests.find(value=>value.path==='payment_intents').params;assert.equal(params.amount,'1000');assert.equal(params['payment_method_types[0]'],'card_present');assert.ok(!Object.keys(params).some(key=>key.includes('application_fee')));
  const payment=f.provider.get('pi_Payment');payment.status='succeeded';payment.amount_received=999;
  await assert.rejects(f.service.paymentStatus(f.req({order_id:prepared.order.id}),'order'),/does not match/);
  assert.equal(f.records().get('Order:'+prepared.order.id).payment_status,'unpaid');
  payment.amount_received=1000;
  const paid=await f.service.paymentStatus(f.req({order_id:prepared.order.id}),'order');assert.equal(paid.paid,true);assert.equal(paid.order.payment_status,'paid');
  await f.service.paymentStatus(f.req({order_id:prepared.order.id}),'order');assert.equal(f.audits().filter(value=>value.action==='stripe.merchant.payment.verified').length,1);
  await assert.rejects(f.service.verify(first.payment_id,{account:'acct_Other',livemode:true}),/account or environment mismatch/);
}));
test('existing display draft stays on the same order and rejects cross-merchant/currency reassignment',()=>withWebhook(async()=>{
  const f=fixture();f.add('Order',{id:'draft',merchant_id:'m1',station_id:'station1',status:'ready_for_payment',payment_status:'unpaid',currency:'GBP',total:10});
  const result=await f.service.preparePOS(f.req({order_id:'draft',station_id:'station1',checkout_key:'b'.repeat(64),order_data:f.cart}));assert.equal(result.order.id,'draft');
  f.add('Order',{id:'other',merchant_id:'m2',station_id:'station1',status:'pending',currency:'GBP'});
  await assert.rejects(f.service.preparePOS(f.req({order_id:'other',station_id:'station1',checkout_key:'c'.repeat(64),order_data:f.cart})),/another merchant/);
  f.add('Order',{id:'legacy',merchant_id:'m1',station_id:'station1',status:'pending',payment_status:'unpaid',total:10});
  await assert.rejects(f.service.preparePOS(f.req({order_id:'legacy',station_id:'station1',checkout_key:'d'.repeat(64),order_data:f.cart})),/catalog currency/);
}));
test('signed webhooks reject alteration, wrong secrets and stale timestamps',()=>{
  const body=Buffer.from('{"id":"evt_Event"}'),time=Math.floor(Date.now()/1000),secret='test-only';
  const signature=crypto.createHmac('sha256',secret).update(time+'.').update(body).digest('hex'),header=`t=${time},v1=${signature}`;
  assert.equal(verifyMerchantStripeSignature(body,header,secret),true);
  assert.equal(verifyMerchantStripeSignature(Buffer.from('{}'),header,secret),false);
  assert.equal(verifyMerchantStripeSignature(body,header,'other'),false);
  assert.equal(verifyMerchantStripeSignature(body,header,secret,(time+301)*1000),false);
});
test('US and UK invoice checkout needs exact capability, preserves metadata and keeps capability out of return query strings',()=>withWebhook(async()=>{
 for(const [country,currency] of [['US','USD'],['GB','GBP']]){
  const f=fixture(),token='f'.repeat(64);f.add('Merchant',{...f.records().get('Merchant:m1'),country,currency});Object.assign(f.account,{country,default_currency:currency.toLowerCase()});
  f.preferences.online={preferred_card_provider:'stripe'};f.add('Invoice',{id:'invoice1',merchant_id:'m1',pay_token:token,status:'pending',amount:12,currency});
  await assert.rejects(f.service.hostedCheckout({body:{invoice_id:'invoice1',token:'bad'}},'invoice'),/not found/);
  const checkout=await f.service.hostedCheckout({body:{invoice_id:'invoice1',token}},'invoice');assert.match(checkout.url,/checkout.stripe.com/);
  const request=f.requests.find(value=>value.path==='checkout/sessions');assert.equal(request.params['line_items[0][price_data][unit_amount]'],'1200');assert.equal(new URL(request.params.success_url).search,'');assert.match(new URL(request.params.success_url).hash,/access=/);
  assert.equal(request.account,'acct_Merchant');assert.equal(request.params['line_items[0][price_data][currency]'],currency.toLowerCase());
  assert.equal((await f.service.hostedCheckout({body:{invoice_id:'invoice1',token}},'invoice')).url,checkout.url);assert.equal(f.requests.filter(value=>value.path==='checkout/sessions').length,1);
  f.add('Invoice',{id:'invoice2',merchant_id:'m1',pay_token:token,status:'pending',amount:12,currency});f.preferences.online={preferred_card_provider:'paypal'};
  await assert.rejects(f.service.hostedCheckout({body:{invoice_id:'invoice2',token}},'invoice'),/Another payment provider is selected/);
  await assert.rejects(f.service.hostedCheckout(f.req({order_id:'pos'}),'order'),/physical Terminal/);
 }
}));
test('pending Stripe target blocks other payment rails and legacy aliases stay retired',()=>{
  assert.throws(()=>assertPayableSolanaTarget({id:'o',total:10,status:'pending',stripe_merchant_payment_id:'reserved'},'order'),/existing payment/);
  for(const path of ['/api/functions/createStripePaymentIntent','/api/functions/createBuilderStripeConnect','/api/functions/triggerManualPayout','/api/merchant/stripe/unknown'])assert.equal(retiredStripePath(path),true,path);
  for(const path of ['/api/merchant/stripe/status','/api/merchant/stripe/terminal/start','/api/merchant/stripe/pos/pin/setup','/api/functions/revokeStripeStaffProof','/api/webhooks/stripe','/assets/StripeCheckout-123.js','/api/ambassador-payments/identity'])assert.equal(retiredStripePath(path),false,path);
});

test('catalog currency confirmation blocks pending other-provider attempts and records an explicit non-FX change',()=>withWebhook(async()=>{
 const f=fixture();f.add('Merchant',{...f.records().get('Merchant:m1'),currency:'USD'});f.setPending();
 await assert.rejects(f.service.confirmCurrency(f.req({currency:'GBP',expected_currency:'USD',confirm_catalog_values:true})),/Reconcile pending/);
 assert.equal(f.records().get('Merchant:m1').currency,'USD');
 const clean=fixture();clean.add('Merchant',{...clean.records().get('Merchant:m1'),currency:'USD'});
 await clean.service.confirmCurrency(clean.req({currency:'GBP',expected_currency:'USD',confirm_catalog_values:true}));
 assert.equal(clean.records().get('Merchant:m1').currency,'GBP');assert.equal(clean.records().get('Product:p1').price,10);assert.equal(clean.audits().at(-1).details.numeric_prices_converted,false);
}));

test('cancellation is authoritative, handles prepared-only carts, and never cancels another payment on the same reader',()=>withWebhook(async()=>{
 const f=fixture(),prepared=await f.service.preparePOS(f.req({station_id:'station1',checkout_key:'e'.repeat(64),order_data:f.cart}));
 const cancelled=await f.service.cancelTerminal(f.req({order_id:prepared.order.id}));assert.equal(cancelled.status,'cancelled');assert.equal(f.requests.some(r=>r.path==='payment_intents'),false);
 const active=fixture(),order=(await active.service.preparePOS(active.req({station_id:'station1',checkout_key:'f'.repeat(64),order_data:active.cart}))).order;
 await active.service.startTerminal(active.req({order_id:order.id,reader_id:'tmr_Reader'}));
 active.provider.set('readerAction',{type:'process_payment_intent',status:'in_progress',process_payment_intent:{payment_intent:'pi_Unrelated'}});
 await assert.rejects(active.service.cancelTerminal(active.req({order_id:order.id})),/different payment/);
 assert.equal(active.requests.some(r=>r.path.endsWith('/cancel_action')),false);assert.equal(active.provider.get('pi_Payment').status,'requires_payment_method');
 active.provider.set('readerAction',{type:'process_payment_intent',status:'in_progress',process_payment_intent:{payment_intent:'pi_Payment'}});
 assert.equal((await active.service.cancelTerminal(active.req({order_id:order.id}))).status,'cancelled');assert.equal(active.records().get('Order:'+order.id).status,'cancelled');
}));

test('duplicate connected-account mappings are rejected across legacy merchants',async()=>{
 const f=fixture();f.add('Merchant',{id:'other',status:'active',country:'GB',stripe_account_id:'acct_Merchant'});
 await assert.rejects(f.service.onboarding(f.req()),/multiple merchants/);assert.equal(f.requests.some(r=>r.path==='account_links'),false);
});

test('new invoices use catalog currency; historical missing-currency invoices and USD-only methods are not relabeled',()=>{
 assert.equal(invoiceCurrencyForMerchant({currency:'GBP'},'GBP'),'GBP');assert.equal(invoiceCurrencyForMerchant({},'USD'),'USD');
 assert.throws(()=>invoiceCurrencyForMerchant({currency:'GBP'},'USD'),/must match/);
 assert.equal(invoiceSolanaSettings({status:'active',currency:'GBP',settings:{solana_pay:{enabled:true}}},{currency:'GBP'},null).enabled,false);
 const args={invoiceNumber:'INV-1',merchantName:'Test merchant',amountUsd:'12.00',currency:'GBP',provider:'stripe',paymentUrl:'https://main.opentill.io/PayInvoice?invoice=1&token=fixture'};
 assert.match(paymentInvoiceEmail(args).text,/Amount: 12.00 GBP/);assert.throws(()=>paymentInvoiceEmail({...args,provider:'north'}),/currency/);
});

test('expired Stripe Checkout session does not generate a second charge or redirect to a closed checkout',()=>withWebhook(async()=>{
 const f=fixture(),token='1'.repeat(64);f.add('Invoice',{id:'expiring',merchant_id:'m1',amount:10,currency:'GBP',status:'pending',pay_token:token});const req={body:{invoice_id:'expiring',token}};
 await f.service.hostedCheckout(req,'invoice');f.provider.get('cs_Session').status='expired';
 await assert.rejects(f.service.hostedCheckout(req,'invoice'),/expired or closed/);assert.equal(f.requests.filter(r=>r.path==='checkout/sessions').length,1);
}));

test('declined reader action retries the same PaymentIntent with a fresh reader action and never creates another intent',()=>withWebhook(async()=>{
 const f=fixture(),order=(await f.service.preparePOS(f.req({station_id:'station1',checkout_key:'2'.repeat(64),order_data:f.cart}))).order,req=f.req({order_id:order.id,reader_id:'tmr_Reader'});
 await f.service.startTerminal(req);f.provider.set('readerAction',{type:'process_payment_intent',status:'failed',process_payment_intent:{payment_intent:'pi_Payment'}});
 assert.equal((await f.service.paymentStatus(req,'order')).retry_available,true);await f.service.startTerminal(req);
 assert.equal(f.requests.filter(r=>r.path==='payment_intents').length,1);const attempts=f.requests.filter(r=>r.path.endsWith('/process_payment_intent'));assert.equal(attempts.length,2);assert.notEqual(attempts[0].key,attempts[1].key);assert.equal(attempts[0].params.payment_intent,attempts[1].params.payment_intent);
}));

test('all POS mutations require verified staff proof and owner bearer cannot grant cashier discounts',()=>withWebhook(async()=>{
 const f=fixture({proofError:true});
 await assert.rejects(f.service.preparePOS(f.req({station_id:'station1',checkout_key:'3'.repeat(64),order_data:f.cart})),/Staff PIN proof required/);
 f.add('Order',{id:'ready',merchant_id:'m1',station_id:'station1',total:10,currency:'GBP',status:'ready_for_payment',payment_status:'unpaid',stripe_pricing_verified:true});
 await assert.rejects(f.service.startTerminal(f.req({order_id:'ready',reader_id:'tmr_Reader'})),/Staff PIN proof required/);
 await assert.rejects(f.service.cancelTerminal(f.req({order_id:'ready'})),/Staff PIN proof required/);
 assert.equal(f.attempts().size,0);assert.equal(f.requests.some(r=>r.method==='POST'),false);
 const cashier=fixture({staffPermissions:{canApplyDiscounts:false,canOpenItems:false}});
 await assert.rejects(cashier.service.preparePOS(cashier.req({station_id:'station1',checkout_key:'4'.repeat(64),order_data:{...cashier.cart,discount_amount:1,total:9}})),/discount|authorized/i);
}));

test('owner explicitly selects Stripe routing with version checks, and another selected processor blocks new Stripe charges',()=>withWebhook(async()=>{
 const f=fixture();f.preferences.terminal={provider:'north',version:2};f.preferences.online={preferred_card_provider:'paypal',version:3};
 const prepared=await f.service.preparePOS(f.req({station_id:'station1',checkout_key:'5'.repeat(64),order_data:f.cart}));
 await assert.rejects(f.service.startTerminal(f.req({order_id:prepared.order.id,reader_id:'tmr_Reader'})),/Another payment provider/);assert.equal(f.attempts().size,0);
 await assert.rejects(f.service.selectRouting(f.req({terminal_version:1,online_version:3})),/preferences changed/);
 await f.service.selectRouting(f.req({terminal_version:2,online_version:3}));assert.equal(f.preferences.terminal.provider,'stripe');assert.equal(f.preferences.online.preferred_card_provider,'stripe');
 const status=await f.service.status(f.req());assert.equal(status.terminal_version,3);assert.equal(status.online_version,4);
 assert.equal((await f.service.startTerminal(f.req({order_id:prepared.order.id,reader_id:'tmr_Reader'}))).paid,false);
}));

const withReaderReview=work=>withWebhook(async()=>{
  const key='OPENTILL_PAY_SURCHARGE_POLICIES',prior=process.env[key];
  const policy={
    mode:'live',country:'US',currency:'usd',merchant_id:'m1',account_id:'acct_Merchant',
    reader_ids:['tmr_Reader'],location_id:'tml_Location',review_id:'review',brands:['visa'],
    approved:true,terminal_preview_verified:true,disclosures_verified:true,refund_process_verified:true,
    guaranteed_minimum:true,minimum_cost_bps:155,minimum_flat_cents:1,
    legal_bps:300,network_bps:300,acquirer_bps:275,effective_at:'2025-01-01T00:00:00Z',expires_at:'2099-01-01T00:00:00Z'
  };
  try{
    process.env[key]=JSON.stringify([policy]);
    const f=fixture();
    f.add('Merchant',{...f.records().get('Merchant:m1'),country:'US',currency:'USD'});
    Object.assign(f.account,{country:'US',default_currency:'usd'});
    const save=(extra={})=>f.service.setSurcharge(f.req({enabled:true,cap_bps:300,version:0,...extra}));
    const present=async(funding='credit')=>{
      await save();
      const prepared=await f.service.preparePOS(f.req({station_id:'station1',checkout_key:'8'.repeat(64),order_data:f.cart}));
      const req=f.req({order_id:prepared.order.id,reader_id:'tmr_Reader'});
      const start=await f.service.startTerminal(req);
      const p=f.provider.get('pi_Payment');
      assert.equal(p.amount,1000);assert.ok(f.requests.some(r=>r.path.endsWith('/collect_payment_method')));
      assert.ok(!f.requests.some(r=>r.path.endsWith('/process_payment_intent')));
      Object.assign(p,{status:'requires_confirmation',amount_details:{surcharge:{enforce_validation:'enabled',status:'available',maximum_amount:30}},
        payment_method:{id:'pm_Matched',created:Math.floor(Date.now()/1000),type:'card_present',card_present:{country:'US',funding,brand:'visa'}}});
      f.provider.set('readerAction',{type:'collect_payment_method',status:'in_progress',collect_payment_method:{payment_intent:p.id,payment_method:p.payment_method.id}});
      const {quote}=await f.service.paymentStatus(req,'order');
      assert.equal(f.requests.filter(r=>r.path.endsWith('/confirm_payment_intent')).length,0);
      return {req,p,quote,start,confirm:(args={})=>f.service.confirmReader(f.req({order_id:prepared.order.id,accepted:true,quote_id:quote.id,...args}))};
    };
    await work({f,present,save,policy});
  }finally{if(prior===undefined)delete process.env[key];else process.env[key]=prior;}
});
test('reviewed reader charges the lowest verified fee once, with approval and a matching receipt',()=>withReaderReview(async({f,present})=>{
  const {p,req,quote,confirm,start}=await present();
  assert.equal(quote.base_cents,1000);assert.equal(quote.fee_cents,16);assert.equal(quote.total_cents,1016);
  await assert.rejects(confirm({accepted:false}),/Confirm/);
  await assert.rejects(confirm({surcharge_amount:1}),/surcharge/);
  await assert.rejects(confirm({quote_id:'f'.repeat(64)}),/changed/);
  assert.equal(p.amount,1000);
  await confirm();
  assert.equal(p.amount,1016);
  await assert.rejects(confirm(),/awaiting approval|confirming/);
  assert.equal(f.requests.filter(r=>r.path.endsWith('/confirm_payment_intent')).length,1);
  Object.assign(p,{status:'succeeded',amount_received:1016,payment_method:'pm_Matched'});
  p.amount_details.surcharge.amount=17;
  await assert.rejects(f.service.paymentStatus(req,'order'),/quote/);
  p.amount_details.surcharge.amount=16;
  await f.service.verify(start.payment_id,{id:'evt_Confirmed',account:f.account.id,livemode:true});
  const result=await f.service.paymentStatus(req,'order');
  assert.equal(result.paid,true);assert.equal(result.order.surcharge_amount,0.16);
  assert.equal(result.order.total,10.16);assert.equal(result.order.surcharge_label,'Credit card surcharge');
}));

for(const funding of ['debit','prepaid','unknown']){
  test('inspected '+funding+' uses the original amount despite maximum and opt-in',()=>withReaderReview(async({present})=>{
    const {p,quote,confirm}=await present(funding);
    assert.equal(quote.fee_cents,0);await confirm();assert.equal(p.amount,1000);
  }));
}
test('owner opt-out and reader or policy changes invalidate an unconfirmed higher fee',()=>withReaderReview(async({f,present,save})=>{
  const {p,req,confirm}=await present();
  p.payment_method.card_present.funding='debit';
  await assert.rejects(confirm(),/changed/);
  p.payment_method.card_present.funding='credit';
  await save({version:1,enabled:false});
  await assert.rejects(confirm(),/changed/);
  assert.equal((await f.service.paymentStatus(req,'order')).quote.fee_cents,0);
  await f.service.cancelTerminal(req);
  assert.equal(p.amount,1000);assert.equal(p.status,'canceled');
}));
test('surcharge owner controls reject stale writes, input rates, preview and other merchants',()=>withReaderReview(async({f,save})=>{
  await assert.rejects(save({minimum_cost_bps:400}),/maximum/);
  await assert.rejects(save({cap_bps:301}),/maximum/);
  await assert.rejects(save({merchant_id:'m2'}),/owner/);
  const req=f.req({cap_bps:300,version:0,enabled:true});
  await assert.rejects(f.service.setSurcharge({...req,merchantPreview:true}),/preview/);
  await assert.rejects(f.service.setSurcharge({...req,user:{...req.user,role:'merchant_manager'}}),/owner/);
  await save();
  await assert.rejects(save(),/Refresh/);
  assert.equal((await f.service.status(f.req())).surcharge.enabled,true);
  delete process.env.OPENTILL_PAY_SURCHARGE_POLICIES;
  assert.equal((await f.service.status(f.req())).surcharge.enabled,false);
  await assert.rejects(save({version:1}),/verified/);
  await save({version:1,enabled:false});
}));
test('base-only paths reject invented client fees, contaminated invoices and changed reader intents',()=>withWebhook(async()=>{
  const f=fixture(),data={station_id:'station1',checkout_key:'9'.repeat(64),order_data:f.cart};
  await assert.rejects(f.service.preparePOS(f.req({...data,order_data:{...f.cart,surcharge_amount:1}})),/surcharge/);
  await assert.rejects(f.service.prepareOnline(f.req({...data,order_data:{...f.cart,surcharge_amount:1}})),/surcharge/);
  const token='5'.repeat(64);
  f.add('Invoice',{id:'inv',merchant_id:'m1',amount:11,currency:'GBP',status:'pending',pay_token:token,surcharge_amount:1});
  await assert.rejects(f.service.hostedCheckout({body:{invoice_id:'inv',token}},'invoice'),/surcharge/);
  const prepared=await f.service.preparePOS(f.req(data));
  const req=f.req({order_id:prepared.order.id,reader_id:'tmr_Reader'});
  await f.service.startTerminal(req);
  f.provider.get('pi_Payment').amount=1040;
  await assert.rejects(f.service.startTerminal(req),/does not match/);
  assert.equal(f.requests.filter(r=>r.path.endsWith('/process_payment_intent')).length,1);
}));

test('only an unchanged unpaid display card total can be converted to PAY at the same station',()=>withWebhook(async()=>{
  const f=fixture();
  const order={...(await f.service.preparePOS(f.req({station_id:'station1',checkout_key:'4'.repeat(64),order_data:f.cart}))).order,
    id:'paired',status:'payment_in_progress',payment_method:'card',stripe_request_hash:null,customer_approved:true};
  const prepare=extra=>{
    f.add('Order',{...order,...extra});
    return f.service.preparePOS(f.req({station_id:'station1',order_id:order.id,checkout_key:'5'.repeat(64),order_data:f.cart}));
  };
  await assert.rejects(prepare({total:10.35}),/changed/);
  await assert.rejects(prepare({payment_method:'cash'}),/unpaid draft/);
  await assert.rejects(prepare({surcharge_amount:0.35}),/surcharge/);
  await assert.rejects(prepare({tip_amount:1}),/changed/);
  assert.equal((await prepare({})).order.surcharge_amount,0);
}));
test('an unassigned reader reservation can be cancelled without creating a provider payment',()=>withWebhook(async()=>{
  const f=fixture();
  const {order}=await f.service.preparePOS(f.req({station_id:'station1',checkout_key:'5'.repeat(64),order_data:f.cart}));
  f.provider.set('readerStatus','offline');
  await assert.rejects(f.service.startTerminal(f.req({order_id:order.id,reader_id:'tmr_Reader'})),/online/);
  assert.equal((await f.service.cancelTerminal(f.req({order_id:order.id}))).status,'cancelled');
  assert.equal(f.requests.filter(r=>r.path==='payment_intents').length,0);
  f.provider.set('readerStatus','online');
  await assert.rejects(f.service.startTerminal(f.req({order_id:order.id,reader_id:'tmr_Reader'})),/existing payment/);
}));
