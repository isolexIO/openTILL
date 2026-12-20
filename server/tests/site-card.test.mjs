import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {cardStatus,cardAllowed,createCard,inspectCard,checkAccount,createSiteCardHook,hostedCardURL} from '../site-card.js';
import {siteCheckout,siteView,checkSitePayments} from '../site-commerce.js';
import {seal} from '../north-core.js';
import pool from '../db.js';

const p={ready:true,enabled:true,chips:true,account:'acct_Isolex',signing:randomUUID(),hook:'we_example'};
const a={id:randomUUID(),provider:'stripe_site',kind:'plan',card_account:p.account,amount_cents:1999,expires_at_ms:Date.now()+1920000};
const sid='cs_live_example0123456789',url='https://checkout.stripe.com/c/pay/'+sid+'#example';
const account={id:p.account,default_currency:'usd',charges_enabled:true,payouts_enabled:true,capabilities:{card_payments:'active'}};
function session(order=a){
 const metadata={opentill_site:order.id,kind:order.kind};
 return {object:'checkout.session',id:sid,url,client_reference_id:order.id,metadata,mode:'payment',livemode:true,
   payment_method_types:['card'],amount_total:1999,amount_subtotal:1999,currency:'usd',expires_at:Math.floor(order.expires_at_ms/1000),
   status:'open',payment_status:'unpaid',payment_intent:null};
}
function paid(order=a){
 const s=session(order);
 const ch={id:'ch_12345678',payment_intent:'pi_12345678',status:'succeeded',livemode:true,paid:true,captured:true,
   amount:1999,amount_captured:1999,currency:'usd',refunded:false,disputed:false,amount_refunded:0,payment_method_details:{type:'card'}};
 return {...s,status:'complete',payment_status:'paid',payment_intent:{id:ch.payment_intent,livemode:true,status:'succeeded',
   currency:'usd',amount:1999,amount_received:1999,metadata:{...s.metadata},latest_charge:ch}};
}
test('only approved live platform purchases use this card route',async()=>{
 for(const kind of ['chip','plan','invoice','ad'])assert.equal(cardAllowed(p,kind),true);
 for(const kind of ['order','wallet','duc','dispenser','pos','__proto__'])assert.equal(cardAllowed(p,kind),false);
 for(const disabled of [{chips:false},{ready:false},{enabled:false}])assert.ok(!cardAllowed({...p,...disabled},'chip'));
 assert.deepEqual(cardStatus(p),{success:true,available:true,configured:true,chips:true,minimum_cents:50});
 assert.equal(await checkAccount(p.account,async()=>account),p.account);
 for(const diff of [{id:'acct_wrong'},{payouts_enabled:false},{charges_enabled:false},{default_currency:'eur'},{capabilities:{}}])
   await assert.rejects(checkAccount(p.account,async()=>({...account,...diff})));
});
test('fixed-price direct Checkout excludes customer secrets, transfer instructions and renewal mandates',async()=>{
 const created=await createCard({...a,token:'private-token',wallet:'private-wallet'},async(path,opts)=>{
   assert.equal(path,'checkout/sessions');assert.equal(opts.key,'site-'+a.id);
   assert.equal(opts.params['line_items[0][price_data][unit_amount]'],'1999');
   assert.equal(opts.params['payment_method_types[0]'],'card');
   assert.equal(opts.params['payment_intent_data[metadata][opentill_site]'],a.id);
   assert.doesNotMatch(JSON.stringify(opts),/private-|subscription|transfer_data|on_behalf_of|application_fee/);
   return session();
 });
 const open={...a,...created};
 assert.equal(siteView(open,true).checkout_url,url);assert.ok(!siteView(open,false).checkout_url);
 const alternate=url.replace('/c/pay/','/g/pay/');
 assert.equal(hostedCardURL(alternate,sid),alternate);
 assert.equal(siteView({...open,url:alternate},true).checkout_url,alternate);
 for(const spoof of [url.replace('/c/','/x/'),alternate.replace('.com/','.com.evil/'),alternate.replace(sid,sid+'X'),url.replace('.com/','.com.bad/'),url.replace(sid,sid+'X'),url.replace('https','http')])
   assert.throws(()=>hostedCardURL(spoof,sid));
 for(const diff of [{kind:'pos'},{amount_cents:49},{amount_cents:50.5},{provider:'moonpay_site'}])await assert.rejects(createCard({...a,...diff},async()=>session()));
});
test('paid requires the exact live session, amount, binding, intent and captured card charge',async()=>{
 const order={...a,session_id:sid};
 assert.equal((await inspectCard(order,{...p,enabled:false},false,async()=>paid())).signature,'stripe:pi_12345678');
 for(const mutate of [
   s=>s.id+='x',s=>s.client_reference_id='other',s=>s.metadata.kind='ad',s=>s.currency='eur',s=>s.amount_total++,
   s=>s.livemode=false,s=>s.payment_status='unpaid',s=>s.status='open',s=>s.payment_intent.status='requires_capture',
   s=>s.payment_intent.metadata.opentill_site='other',s=>s.payment_intent.amount_received--,s=>s.payment_intent.transfer_data={},
   s=>s.payment_intent.latest_charge.refunded=true,s=>s.payment_intent.latest_charge.disputed=true,
   s=>s.payment_intent.latest_charge.payment_intent='other',s=>s.payment_intent.latest_charge.amount_refunded++,
   s=>s.payment_intent.latest_charge.captured=false,s=>s.payment_intent.latest_charge.payment_method_details.type='crypto'
 ]){
   const s=paid();mutate(s);await assert.rejects(inspectCard(order,p,false,async()=>s));
 }
 await assert.rejects(inspectCard(order,{...p,account:'acct_other'},false,async()=>paid()));
});
test('cancel checks the session again, including concurrent completion',async()=>{
 const order={...a,state:'open',session_id:sid};
 const seen=[];
 for(const result of [{...session(),status:'expired'},paid(),session()]){
   const r=await inspectCard(order,p,true,async path=>{seen.push(path);if(path.endsWith('/expire'))throw Error();return result;});
   assert.equal(r.status,result.status==='complete'?'paid':result.status);
 }
 assert.equal(seen.length,6);
});
test('only a signed recent platform event can wake reconciliation',async()=>{
 const ids=[],handler=createSiteCardHook({load:async()=>p,notify:async id=>ids.push(id)});
 async function send(diff,age=0,bad=false){
  const body=Buffer.from(JSON.stringify({type:'checkout.session.completed',livemode:true,data:{object:paid()},...diff}));
  const t=Math.floor(Date.now()/1000)-age;
  const digest=createHmac('sha256',bad?'wrong':p.signing).update(t+'.').update(body).digest('hex');
  return handler({get:()=> 't='+t+',v1='+digest,body},{set(){},sendStatus:n=>n,status:n=>({json:()=>n})});
 }
 assert.equal(await send({},0,true),400);assert.equal(await send({},400),400);
 for(const diff of [{livemode:false},{account:'acct_X'},{type:'unrelated'}])assert.equal(await send(diff),200);
 assert.deepEqual(ids,[]);assert.equal(await send({}),200);assert.deepEqual(ids,[a.id]);
});
test('full checkout reserves once, survives browser closure and settles only once without touching the Solana ledger',async t=>{
 const old={...process.env};t.after(()=>{for(const k of ['JWT_SECRET','STRIPE_SECRET_KEY'])if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];});
 process.env.JWT_SECRET=randomUUID();process.env.STRIPE_SECRET_KEY=['sk','live','fixture'].join('_');
 const envelope=seal(JSON.stringify(p),process.env.JWT_SECRET,'site-card-v1');
 let attempt,payload,open,settled=false,posts=0,fulfillments=0;
 const db={async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(sql,v){
   if(/^(CREATE TABLE|INSERT IGNORE|INSERT INTO audit_logs|UPDATE site_commerce_attempts SET checked)/.test(sql))return [{}];
   if(sql.startsWith('SELECT * FROM site_card_profile'))return [[{enabled:1,chips:1,version:1,envelope}]];
   if(sql.startsWith('SELECT * FROM site_commerce_profile'))return [[{enabled:0,version:1}]];
   if(sql.startsWith('SELECT id FROM site_commerce_attempts'))return [[{id:attempt}]];
   if(sql.startsWith('INSERT INTO site_commerce_attempts')){payload=v[2];return [{}];}
   if(sql.startsWith('UPDATE site_commerce_attempts SET state')){payload=v[3];return [{}];}
   if(sql.startsWith('SELECT payload FROM site_commerce_attempts'))return [[{payload}]];
   throw Error(sql);
 }};
 t.mock.method(pool,'getConnection',async()=>db);t.mock.method(pool,'query',db.query);
 t.mock.method(globalThis,'fetch',async(path,opts)=>{
   assert.equal(opts.headers['Stripe-Account'],undefined);
   if(path.endsWith('/account'))return Response.json(account);
   if(opts.method==='POST'){
     posts++;assert.equal(opts.body.get('line_items[0][price_data][unit_amount]'),'1999');
     open={...a,id:attempt,expires_at_ms:Number(opts.body.get('expires_at'))*1000};return Response.json({...session(open),url:url.replace('/c/','/g/')});
   }
   assert.match(path,/checkout\/sessions\/cs_live_/);return Response.json(settled?paid(open):session(open));
 });
 const adapter={locate:async()=>({id:'invoice',owner:'owner',attempt}),reserve:async(db,req,target,x)=>{attempt=x.id;return {amount:'19.99'};},
   finish:async(db,req,x,r)=>{assert.equal(r.signature,'stripe:pi_12345678');fulfillments++;}};
 const req={body:{kind:'plan',action:'start',provider:'stripe_site',amount_cents:1}};
 const first=await siteCheckout(req,adapter);
 assert.equal(first.checkout_url,url.replace('/c/','/g/'));assert.equal(first.amount_cents,1999);
 assert.equal((await siteCheckout({body:{...req.body,provider:'moonpay_site'}},adapter)).id,first.id);
 assert.equal(posts,1);assert.equal(fulfillments,0);
 await assert.rejects(siteCheckout({body:{...req.body,action:'cancel',attempt_id:randomUUID()}},adapter));
 settled=true;await checkSitePayments({plan:adapter});assert.equal(fulfillments,1);
 assert.equal((await siteCheckout({body:{...req.body,action:'status'}},adapter)).status,'paid');
 assert.equal(fulfillments,1);
});
