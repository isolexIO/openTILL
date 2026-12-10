import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import vm from 'node:vm';
import { gatewayEnabled, terminalGatewaysEnabled, paymentSettingsTabs, availablePaymentTab, paymentSetupTileVisible } from '../../src/lib/paymentGatewayVisibility.js';

const data = (...ids) => ({success:true,gateways:ids.map(id=>({id,enabled:true}))});

test('merchant gateway visibility fails closed without a successful availability response', () => {
  for (const value of [null,{}, {success:false,gateways:[{id:'paypal',enabled:true}]}, {success:true,gateways:null}]) {
    assert.equal(gatewayEnabled(value,'paypal'),false);
    assert.deepEqual(paymentSettingsTabs(value),[]);
  }
  for (const enabled of [false,1,'true',null]) assert.equal(gatewayEnabled({success:true,gateways:[{id:'paypal',enabled}]},'paypal'),false);
});

test('merchant setup options follow individual switches without treating wallet ramps as Commerce', () => {
  const northOnly=data('north');
  assert.deepEqual(paymentSettingsTabs(northOnly),['terminals','onboarding','channels']);
  assert.equal(paymentSetupTileVisible('paypal_setup',northOnly),false);
  assert.equal(paymentSetupTileVisible('moonpay_setup',northOnly),false);
  assert.equal(paymentSetupTileVisible('moonpay_ramps',northOnly),true);
  assert.equal(paymentSetupTileVisible('opentill_payments',data()),true);
  assert.equal(terminalGatewaysEnabled(data('solana_pay','paypal','moonpay_commerce')),false);
  assert.equal(terminalGatewaysEnabled(data('non_integrated_terminal')),true);
});

test('disabled deep links select an enabled setup and keep historical reports reachable', () => {
  assert.equal(availablePaymentTab('paypal',['wallet','onboarding']),'wallet');
  assert.equal(availablePaymentTab('paypal',['terminals']),'terminals');
  assert.equal(availablePaymentTab('wallet',[]),'commerce-reports');
  assert.equal(availablePaymentTab('reports',[]),'reports');
  assert.equal(availablePaymentTab('commerce-reports',['wallet']),'commerce-reports');
});

// Render the actual page with effects paused. This checks that hidden settings
// components are not mounted, without credentials, RPC or payment operations.
const source=readFileSync(new URL('../../src/pages/OpenTILLPayments.jsx',import.meta.url),'utf8');
const compiled=transformSync(source,{loader:'jsx',format:'cjs'}).code;
function render(flags,requested='wallet',failed=false){
  const component=name=>Object.assign(()=>null,{componentName:name});
  const states=[requested,false,'merchant-1',{configured:false,onboarding_status:'not_started'},'','',false,false];
  let cursor=0;
  const react={createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),Fragment:'fragment',useEffect:()=>{},useState:()=>[states[cursor++],()=>{}]};
  const availability={data:failed?null:flags,ready:!failed,isLoading:false,isError:failed,enabled:id=>!failed&&gatewayEnabled(flags,id),refresh:()=>{}};
  const modules={react,'@/hooks/usePaymentGateways':{__esModule:true,default:()=>availability},'@/hooks/usePaymentAvailability':{usePaymentAvailability:()=>({cardsAvailable:true,ebtAvailable:false})},'@/lib/paymentGatewayVisibility':{paymentSettingsTabs,availablePaymentTab,terminalGatewaysEnabled},'@/utils':{createPageUrl:name=>'/'+name}};
  const require=name=>modules[name]||new Proxy({__esModule:true,default:component(name.split('/').at(-1))},{get:(object,key)=>key in object?object[key]:component(key)});
  const module={exports:{}};
  vm.runInNewContext(compiled,{require,module,exports:module.exports,window:{location:{search:''}},URLSearchParams,console});
  return module.exports.default();
}
function nodes(tree){return !tree||typeof tree!=='object'?[]:[tree,...(tree.children||[]).flatMap(nodes)];}
function named(tree,name){return nodes(tree).filter(node=>node.type?.componentName===name);}

test('disabled direct PayPal link mounts North setup only, with no disabled provider forms',()=>{
  const tree=render(data('north'),'paypal');
  assert.equal(named(tree,'PayPalSettings').length,0);
  assert.equal(named(tree,'MoonPayCommerceSettings').length,0);
  assert.equal(named(tree,'NorthBoardingPanel').length,1);
  assert.equal(named(tree,'Tabs')[0].props.value,'terminals');
  assert.deepEqual(named(tree,'TabsTrigger').map(node=>node.props.value),['terminals','onboarding','channels','commerce-reports','reports']);
});

test('all disabled gateways and failed availability never mount gateway setup forms',()=>{
  for(const failed of [false,true]){
    const tree=render(data(),'wallet',failed);
    for(const name of ['PayPalSettings','MoonPayCommerceSettings','CardTerminalSetup','NorthBoardingPanel'])assert.equal(named(tree,name).length,0,name);
    assert.deepEqual(named(tree,'TabsTrigger').map(node=>node.props.value),['commerce-reports','reports']);
    assert.equal(named(tree,'NorthPaymentReport').length,1);
    assert.equal(named(tree,'MoonPayCommerceReport').length,1);
    assert.equal(named(tree,'NorthChannelSettings').length,1);
    assert.equal(named(tree,'NorthChannelSettings')[0].props.historyOnly,true);
  }
});
