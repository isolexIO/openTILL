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
 assert.match(text(tree),/separate from the \$25 USD monthly openTILL PAY Chip/);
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
 const modules={
  react,
  '@/lib/stripeMerchantClient':{stripeMerchantRequest:async(action,body)=>{calls.push({action,body});return action==='onboarding'?{success:true,url:'https://connect.stripe.com/setup/new-link'}:status;},openStripeURL:url=>destinations.push(url)},
  '@/lib/stripeSetupVisibility':{stripeSetupControls},
  '../../../shared/currency.js':{SUPPORTED_MERCHANT_CURRENCIES:['USD','GBP']},
  '../../../shared/stripe-merchant-policy.js':{STRIPE_INTERNET_READERS:{one:'Supported reader'},stripeInternetReaderName:r=>r.device_type},
  './StripePOSPINSetup':{__esModule:true,default:()=>null},
  './StripeProcessingRates':{__esModule:true,default:Rates},
 };
 const Component=load('src/components/payment/StripeMerchantSetup.jsx',modules,{window:{location:{search}}});
 const tree=Component({merchantId:'merchant-one'});
 return {tree,calls,destinations,effects};
}
const available={success:true,eligible:true,enabled:true,configured:true,can_manage:true,country:'US',connected:false,chip_active:true,processing_rates:verifiedRates};

test('setup renders the server rate schedule before Connect and provides missing-country guidance without unlocking Connect',()=>{
 const ready=setup({status:available}),all=nodes(ready.tree),rateIndex=all.findIndex(n=>n.type===Rates),connectIndex=all.findIndex(n=>n.type==='button'&&text(n)==='Connect Stripe');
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
