import test from 'node:test';
import assert from 'node:assert/strict';
import {northStore} from '../north-store.js';
import {initializeCardGateways} from '../card-gateways.js';
import {PAYMENT_GATEWAYS} from '../../shared/card-gateway-policy.js';
import {GATEWAY_SETUP_FUNCTIONS,canAdministerDisabledGateways,assertGatewaySetupAvailable,assertMerchantGatewaySettingsChange,gatewaySetupProvider,paymentGatewaySettingsGuard} from '../payment-gateway-settings.js';

const merchant={user:{id:'owner',role:'merchant_owner',status:'active'}};
const admin={user:{id:'super',role:'super_admin',status:'active'}};
function disabledDatabase(){
 const reads=[];
 return {reads,async query(sql){reads.push(sql);if(sql.includes('card_gateway_availability'))return [[]];if(sql.includes('payment_availability_settings'))return [[{card_status:'coming_soon',ebt_status:'coming_soon',version:0}]];throw Error('Unexpected query');}};
}
test('gateway migration only inserts missing defaults and never overwrites a disabled provider',async()=>{
 const existing=new Map([['paypal',false],['north',true],['non_integrated_terminal',true]]),created=[];
 let seededFee=false;
 await initializeCardGateways({async query(sql,args){
   if(sql.startsWith('CREATE TABLE')){
     if(sql.includes('solana_pay_fee_config')){
       assert.match(sql,/enabled BOOLEAN NOT NULL DEFAULT FALSE/);
       assert.match(sql,/fee_bps SMALLINT UNSIGNED NOT NULL DEFAULT 0/);
     }
     return;
   }
   if(sql.startsWith('INSERT IGNORE INTO solana_pay_fee_config')){
     assert.equal(sql,'INSERT IGNORE INTO solana_pay_fee_config (id) VALUES (1)');
     seededFee=true;
     return;
   }
   assert.match(sql,/^INSERT IGNORE INTO card_gateway_availability/);
   created.push(args[0]);
   if(!existing.has(args[0]))existing.set(args[0],args[1]);
 }});
 assert.equal(seededFee,true,'seed the separate opt-in fee without updating existing settings');
 assert.equal(existing.get('paypal'),false);assert.equal(existing.get('north'),true);
 assert.equal(existing.get('solana_pay'),true);
 assert.equal(existing.get('non_integrated_terminal'),true,'retired historical row is preserved');
 assert.equal(created.includes('non_integrated_terminal'),false,'retired gateway is never initialized');
 assert.equal(existing.get('stripe'),false,'new Stripe installations require explicit Super Admin enablement');
 assert.deepEqual(created,PAYMENT_GATEWAYS.map(gateway=>gateway.id));
});
test('disabled setup can only be maintained by an active unimpersonated Super Admin',async()=>{
 const db=disabledDatabase();
 await assert.rejects(assertGatewaySetupAvailable(merchant,'paypal',db),{code:'CARD_GATEWAY_DISABLED'});
 await assertGatewaySetupAvailable(admin,'paypal',db);
 for(const req of [{...admin,actor:{}},{...admin,merchantContext:{}},{...admin,merchantPreview:true},{...admin,demoSession:true},{user:{...admin.user,demo_session:true}},{user:{...admin.user,is_impersonating:true}},{user:{...admin.user,status:'suspended'}},{user:{...admin.user,role:'admin'}}]){
  assert.equal(canAdministerDisabledGateways(req),false);
  await assert.rejects(assertGatewaySetupAvailable(req,'paypal',db),{code:'CARD_GATEWAY_DISABLED'});
 }
});
test('gateway setup guards do not block payment confirmation, reports, webhooks or reconciliation',()=>{
 for(const name of ['findSolanaPayTransaction','getPayPalCheckout','getMoonPayCommerceCheckout','getMoonPayCommerceReport','getNorthPaymentReport','confirmNorthPayment','syncNorthBoarding'])assert.equal(Object.hasOwn(GATEWAY_SETUP_FUNCTIONS,name),false);
 for(const name of ['savePayPalConfiguration','submitMoonPayCommerceOnboarding','startNorthBoarding'])assert.ok(GATEWAY_SETUP_FUNCTIONS[name]);
});
test('saving unrelated merchant settings preserves disabled gateways without blocking',async()=>{
 const db=disabledDatabase(),old={currency:'USD',solana_pay:{enabled:true,wallet_address:'unchanged'},payment_gateways:{non_integrated:{enabled:true},ebt:{enabled:false}}};
 await assertMerchantGatewaySettingsChange(merchant,old,{...structuredClone(old),currency:'CAD'},db);
 assert.equal(db.reads.length,0);
});
test('disabled gateway subtrees cannot be enabled, edited or removed by a direct merchant write',async()=>{
 for(const path of ['solana_pay','non_integrated','ebt']){
  const db=disabledDatabase(),old=path==='solana_pay'?{solana_pay:{enabled:false}}:{payment_gateways:{[path]:{enabled:false}}};
  const changed=path==='solana_pay'?{solana_pay:{enabled:true}}:{payment_gateways:{[path]:{enabled:true}}};
  await assert.rejects(assertMerchantGatewaySettingsChange(merchant,old,changed,db),{status:409});
  await assert.rejects(assertMerchantGatewaySettingsChange(merchant,old,{},db),{status:409});
  await assertMerchantGatewaySettingsChange(admin,old,changed,db);
 }
});

test('direct setup route guards match Express case and trailing-slash semantics',async()=>{
 for(const path of ['/savePayPalConfiguration','/savepaypalconfiguration/','/SAVEPAYPALCONFIGURATION'])assert.equal(gatewaySetupProvider(path),'paypal');
 for(const path of ['/getNorthPaymentReport','/__proto__','/savePayPalConfigurationExtra'])assert.equal(gatewaySetupProvider(path),null);
 const original=northStore.query;
 northStore.query=async()=>[[]];
 const invoke=request=>new Promise(resolve=>{
  const response={statusCode:200,status(code){this.statusCode=code;return this;},json(body){resolve({status:this.statusCode,body});}};
  paymentGatewaySettingsGuard({method:'POST',path:'/SAVEpaypalConfiguration/',...request},response,error=>resolve(error?{status:error.status,code:error.code}:{status:200}));
 });
 try{
  assert.equal((await invoke({})).status,401);
  assert.equal((await invoke(merchant)).code,'CARD_GATEWAY_DISABLED');
  assert.equal((await invoke(admin)).status,200);
  assert.equal((await invoke({...admin,actor:{id:'real-user'}})).code,'CARD_GATEWAY_DISABLED');
 }finally{northStore.query=original;}
 await assertMerchantGatewaySettingsChange(undefined,{currency:'USD'},{currency:'CAD'},disabledDatabase());
});
