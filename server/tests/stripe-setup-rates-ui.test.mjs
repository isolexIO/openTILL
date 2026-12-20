import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import {stripeSetupControls} from '../../src/lib/stripeSetupVisibility.js';

const createElement=(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)});
const nodes=tree=>!tree||typeof tree!=='object'?[]:[tree,...(tree.children||[]).flatMap(nodes)];
const text=tree=>(tree?.children||[]).map(child=>typeof child==='object'?text(child):String(child??'')).join(' ');
function load(file,modules={},globals={}){
 const code=transformSync(readFileSync(new URL('../../'+file,import.meta.url),'utf8'),{loader:'jsx',format:'cjs'}).code;
 const module={exports:{}};
 vm.runInNewContext(code,{module,exports:module.exports,React:{createElement,Fragment:'fragment'},Intl,URLSearchParams,AbortController,console,require:name=>{assert.ok(modules[name],'Unexpected import: '+name);return modules[name];},...globals});
 return module.exports.default;
}
const Rates=load('src/components/payment/StripeProcessingRates.jsx');
const values=tree=>nodes(tree).filter(node=>node.type==='dd').map(text);

const verifiedRates={configured:true,source:'stripe_connect_pricing',scope:'default',verified_at:'2026-12-09T19:30:00.000Z',platform_fee_percent:0.8,processing_rate_percent:null,processing_flat_fee:null,currency:null};

test('verified Stripe Connect default displays the platform fee separately from Stripe and monthly Chip charges',()=>{
 const tree=Rates({rates:verifiedRates});
 assert.deepEqual(values(tree),['0.8%']);
 assert.match(text(tree),/Default platform processing fee/);
 assert.match(text(tree),/Stripe processing charges follow your Stripe account pricing/);
 assert.match(text(tree),/not your total card-processing cost/);
 assert.match(text(tree),/Account-specific terms may differ from this default/);
 assert.match(text(tree),/No Chip purchase or subscription is required for openTILL PAY/);
 assert.doesNotMatch(text(tree),/Not configured|Per-transaction fee|2\.9%|live quote/i);
 const time=nodes(tree).find(node=>node.type==='time');
 assert.equal(text(time),'2026-12-09');assert.equal(time.props.dateTime,'2026-12-09T19:30:00.000Z');assert.match(text(tree),/\(UTC\)/);
});

test('unverified, wrong-source and invalid Stripe snapshots never fall back to legacy merchant rates',()=>{
 for(const rates of [null,{}, {...verifiedRates,configured:false}, {...verifiedRates,source:'merchant_settings',processing_rate_percent:2.9,processing_flat_fee:0.3}, {...verifiedRates,scope:'custom'}, {...verifiedRates,verified_at:null}, {...verifiedRates,verified_at:'not-a-date'}, {...verifiedRates,platform_fee_percent:null}, {...verifiedRates,platform_fee_percent:'0.8'}, {...verifiedRates,platform_fee_percent:-1}, {...verifiedRates,platform_fee_percent:101}]){
  const tree=Rates({rates});assert.equal(values(tree).length,0);assert.match(text(tree),/Stripe pricing has not been verified/);assert.doesNotMatch(text(tree),/0\.8%|2\.9%|0\.30/);
 }
});

test('zero is a valid verified platform fee and verification dates are displayed in UTC',()=>{
 const tree=Rates({rates:{...verifiedRates,platform_fee_percent:0,verified_at:'2026-12-08T23:30:00-05:00'}});
 assert.deepEqual(values(tree),['0%']);
 assert.equal(text(nodes(tree).find(node=>node.type==='time')),'2026-12-09');
});

function setup({status,search='?tab=stripe'}={}){
 const effects=[],calls=[],destinations=[];
 const states=[status,'','',false,false,[],'','','','',false];let index=0;
 const react={createElement,Fragment:'fragment',useState:initial=>[index<states.length?states[index++]:initial,()=>{}],useEffect:fn=>effects.push(fn)};
 let edited;
 const Surcharge=load('src/components/payment/StripeSurchargeSetup.jsx',{
  react:{useState:initial=>[edited??initial,value=>{edited=value;}]},
 });
 const modules={
  react,
  '@/lib/stripeMerchantClient':{stripeMerchantRequest:async(action,body)=>{calls.push({action,body});return action==='onboarding'?{success:true,url:'https://connect.stripe.com/setup/new-link'}:status;},openStripeURL:url=>destinations.push(url)},
  '@/lib/stripeSetupVisibility':{stripeSetupControls},
  '../../../shared/currency.js':{SUPPORTED_MERCHANT_CURRENCIES:['USD','GBP']},
  '../../../shared/stripe-merchant-policy.js':{STRIPE_INTERNET_READERS:{one:'Supported reader'},stripeInternetReaderName:r=>r.device_type},
  '@/components/payment/ProcessorReaders':{__esModule:true,default:'processor-readers'},
  './StripePOSPINSetup':{__esModule:true,default:()=>null},
  './StripeProcessingRates':{__esModule:true,default:Rates},
  './StripeSurchargeSetup':{__esModule:true,default:Surcharge},
 };
 const Component=load('src/components/payment/StripeMerchantSetup.jsx',modules,{window:{location:{search}}});
 const tree=Component({merchantId:'merchant-one'});
 const panel=nodes(tree).find(node=>node.type===Surcharge);
 return {tree,calls,destinations,effects,surcharge:()=>panel?Surcharge(panel.props):null};
}
const available={success:true,eligible:true,enabled:true,configured:true,can_manage:true,country:'US',connected:false,processing_rates:verifiedRates};

test('setup renders the server rate schedule before Connect and provides missing-country guidance without unlocking Connect',()=>{
 const ready=setup({status:available}),all=nodes(ready.tree),rateIndex=all.findIndex(n=>n.type===Rates),connectIndex=all.findIndex(n=>n.type==='button'&&text(n)==='Connect Stripe');
 assert.equal(all.find(n=>n.type==='processor-readers').props.processor,'stripe');
 assert.ok(rateIndex>=0&&rateIndex<connectIndex);
 assert.equal(all[rateIndex].props.rates,available.processing_rates);
 const missing=setup({status:{...available,country:null,eligible:false}});
 assert.ok(nodes(missing.tree).some(n=>n.type==='a'&&n.props.href==='/MerchantSetup'));
 assert.equal(nodes(missing.tree).find(n=>n.type==='button'&&text(n)==='Connect Stripe').props.disabled,true);
 assert.equal(missing.calls.length,0);
});

test('expired onboarding link requires an explicit Continue action; page effects only refresh status',async()=>{
 const value=setup({status:available,search:'?tab=stripe&refresh=1'});
 assert.match(text(value.tree),/Stripe setup link expired or was already used/);
 const button=nodes(value.tree).find(n=>n.type==='button'&&text(n)==='Continue Stripe verification');assert.ok(button);assert.equal(button.props.disabled,false);
 assert.equal(value.calls.length,0);value.effects.forEach(effect=>effect());await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(value.calls.map(call=>call.action),['status']);assert.equal(value.destinations.length,0);
 await button.props.onClick();assert.deepEqual(value.calls.map(call=>call.action),['status','onboarding']);assert.deepEqual(value.destinations,['https://connect.stripe.com/setup/new-link']);
 assert.equal(value.calls[1].body.merchant_id,'merchant-one');
 const unrelated=setup({status:available,search:'?tab=paypal&refresh=1'});assert.doesNotMatch(text(unrelated.tree),/setup link expired/);
});

const reviewed={enabled:false,opted_in:false,reviewed:true,available:true,cap_bps:300,version:5};
function surchargeSetup(changes={},account={}){
 const fixture=setup({status:{...available,connected:true,ready:true,surcharge:{...reviewed,...changes},...account}});
 const button=label=>nodes(fixture.surcharge()).find(node=>node.type==='button'&&text(node)===label);
 const input=()=>nodes(fixture.surcharge()).find(node=>node.type==='input');
 const edit=value=>input().props.onChange({target:{value}});
 return {...fixture,button,input,edit};
}

test('surcharge activation requires a connected merchant owner, ready account and current review',()=>{
 assert.equal(setup({status:available}).surcharge(),null);
 const staff=surchargeSetup({},{can_manage:false});
 assert.equal(staff.input(),undefined);
 assert.equal(staff.button('Enable surcharge'),undefined);
 for(const fixture of [surchargeSetup({reviewed:false}),surchargeSetup({available:false}),surchargeSetup({version:null}),surchargeSetup({},{ready:false}),surchargeSetup({},{surcharge:null})]){
  const enable=fixture.button('Enable surcharge');
  assert.equal(enable.props.disabled,true);
  enable.props.onClick();
  assert.deepEqual(fixture.calls,[]);
 }
});

test('owner opts in explicitly using integer basis points and current version, then refreshes the account',async()=>{
 for(const [input,cap] of [['3.00',300],['2.09',209],['1,2',120],['.01',1]]){
  const fixture=surchargeSetup();
  fixture.edit(input);
  assert.deepEqual(fixture.calls,[]);
  const enable=fixture.button('Enable surcharge');
  assert.equal(enable.props.disabled,false);
  await enable.props.onClick();
  assert.deepEqual(fixture.calls.map(c=>c.action),['surcharge','status','readers']);
  assert.deepEqual({...fixture.calls[0].body},{merchant_id:'merchant-one',enabled:true,cap_bps:cap,version:5});
 }
 const fixture=surchargeSetup({enabled:true,cap_bps:197});
 assert.equal(fixture.input().props.value,'1.97');
 assert.equal(fixture.button('Save surcharge limit').props.disabled,true);
 fixture.edit('0.99');
 await fixture.button('Save surcharge limit').props.onClick();
 assert.equal(fixture.calls[0].body.cap_bps,99);
});

test('invalid surcharge limits never submit, and a paused preference remains removable',async()=>{
 const fixture=surchargeSetup({enabled:true,cap_bps:175});
 for(const input of ['', '0', '0.00', '3.01', '4', '-1', '2.999', '1e0', '1%', 'NaN']){
  fixture.edit(input);
  const save=fixture.button('Save surcharge limit');
  assert.equal(save.props.disabled,true,input);
  save.props.onClick();
 }
 assert.deepEqual(fixture.calls,[]);
 for(const value of [fixture,surchargeSetup({enabled:false,opted_in:true,cap_bps:175,available:false,reviewed:false},{ready:false})]){
  const disable=value.button('Turn off surcharge');
  assert.equal(disable.props.disabled,false);
  if(value!==fixture)assert.match(text(value.surcharge()),/Paused/);
  await disable.props.onClick();
  assert.deepEqual({...value.calls[0].body},{merchant_id:'merchant-one',enabled:false,cap_bps:175,version:5});
 }
});

test('pricing links to the dedicated PAY setup only when visible and keeps North controls separate',()=>{
 const modules={react:{useState:v=>[v,()=>{}]},'lucide-react':{}};
 for(const ui of ['button','label','switch','select','card','alert'])modules['@/components/ui/'+ui]={};
 const Pricing=load('src/components/settings/PricingTab.jsx',modules);
 for(const stripeSetupAvailable of [true,false])for(const northAvailable of [true,false]){
  const tree=Pricing({stripeSetupAvailable,northAvailable,settings:{}});
  assert.equal(nodes(tree).some(n=>n.type==='a'&&n.props.href==='/Settings?tab=stripe'),stripeSetupAvailable);
  assert.equal(nodes(tree).some(n=>typeof n.type==='function'&&n.type.name==='NorthPricing'),northAvailable);
 }
});
