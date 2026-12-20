import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformSync} from 'esbuild';
import React from 'react';
import * as icons from 'lucide-react';
import * as gateways from '../../src/lib/paymentGatewayVisibility.js';
import * as stripe from '../../src/lib/stripeSetupVisibility.js';
import * as mercury from '../../src/lib/mercuryReferral.js';

// Exercise the actual route, catalog and card handlers without a browser or API.
function jsx(path, modules = {}) {
  const source = readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
  const {code} = transformSync(source, {loader:'jsx', format:'cjs'});
  return (extra = {}, globals = {}) => {
    const module = {exports:{}};
    const deps = {'lucide-react':icons, ...modules, ...extra};
    const require = name => {
      assert.ok(name in deps, 'Unmocked module ' + name);
      return deps[name];
    };
    runInNewContext(code, {module, exports:module.exports, require, React, ...globals});
    return module.exports;
  };
}
const catalog = jsx('components/system-menu/systemMenuItems.jsx', {'@/lib/mercuryReferral':mercury})();
const view = jsx('components/system-menu/SystemMenuView.jsx', {
  '@/components/support/QuickGuide':'quick-guide',
  '@/components/ui/card':{Card:'article',CardHeader:'header',CardTitle:'h3',CardDescription:'p',CardContent:'div'},
  '@/components/ui/badge':{Badge:'span'}, 'framer-motion':{motion:{div:'div'}},
})();
const empty = () => null;
const locked = () => null;
const page = jsx('pages/SystemMenu.jsx', {
  '@/components/merchant/MerchantMarketingTools':empty,
  '@/components/reports/DayCloseout':empty,
  '@/components/system-menu/systemMenuItems':catalog, '@/components/system-menu/SystemMenuView':view,
  '@/lib/stripeSetupVisibility':stripe, '@/lib/paymentGatewayVisibility':gateways,
  '@/utils':{createPageUrl:name => '/' + name.toLowerCase()},
  '@/lib/i18n/useLanguage':{useLanguage:() => ({t:key => key})},
  '@/components/auth/WalletAttendance':empty, '../components/system-menu/AdvertisingTile':empty,
  '../components/shared/CommunityLinks':empty, '../components/motherboard/LockedFeatureTile':locked,
});
const owner = {id:'owner', role:'merchant_owner', status:'active', merchant_id:'shop'};
const core = ['pos','orders','products','departments','modifiers','users','settings','merchant_chips','motherboard'];

async function render(user, {features = [], enabled = [], cached = null,merchantFailed=false,demo=false} = {}) {
  const requests = [], effects = [], state = [];
  let cursor = 0;
  const hooks = {
    useState(initial) {
      const slot = cursor++;
      if (!(slot in state)) state[slot] = initial;
      return [state[slot], next => {state[slot] = next;}];
    },
    useEffect(fn) { effects.push(fn); },
    useMemo:fn => fn(),
  };
  const localStorage = {getItem:key => key === 'pinLoggedInUser' ? JSON.stringify(cached) : null};
  const window = {location:{href:''}, localStorage};
  const data = {success:true, gateways:enabled.map(id => ({id, enabled:true}))};
  const filter = async ({merchant_id}) => {requests.push(merchant_id); return [];};
  const entities = {
    Merchant:{async get(id) {requests.push(id);if(merchantFailed)throw Error('Stats unavailable');return {id, status:'active',is_demo:demo};}},
    GeneratedWebsite:{filter}, Order:{filter}, Product:{filter}, SupportTicket:{filter},
  };
  const {default:SystemMenu} = page({
    react:hooks,
    '@/lib/AuthContext':{useAuth:() => ({user, isLoadingAuth:false, isAuthenticated:!!user})},
    '@/api/openTILLClient':{openTILL:{entities, auth:{me:async () => user, isMerchantPreview:() => !!user?.is_impersonating}}},
    '@/hooks/usePaymentGateways':() => ({data, enabled:id => gateways.gatewayEnabled(data,id)}),
    '../components/motherboard/useMerchantFeatures':{useMerchantFeatures:() => ({
      hasFeature:id => features.includes(id), loading:false, isAdmin:false,
    })},
  }, {window, localStorage, console});
  SystemMenu();
  for (const effect of effects) effect();
  await new Promise(resolve => setImmediate(resolve));
  cursor = 0;
  const root = SystemMenu();
  const screen = root?.type === React.Fragment
    ? React.Children.toArray(root.props.children).find(child => child.type === view.default)
    : root;
  const {visibleItems = [], renderTile} = screen?.props || {};
  const tiles = new Map(visibleItems.map(item => [item.id,renderTile(item)]));
  return {tiles, screen, requests, window,openDay:()=>{
    view.SystemMenuTile(tiles.get('day_closeout').props).props.onClick();
    cursor=0;
    return SystemMenu();
  }};
}

test('a newly signed-up owner gets setup and working core tiles without any staff permission list', async () => {
  const {tiles, screen, window, requests} = await render(owner, {cached:{...owner,role:'cashier',merchant_id:'other'}});
  assert.equal(screen.type, view.default);
  const children = React.Children.toArray(view.default(screen.props).props.children);
  assert.ok(children.some(child => child.props?.href === '/MerchantSetup'), 'Business setup link');
  for (const id of core) assert.equal(tiles.get(id)?.type, view.SystemMenuTile, id);
  for (const id of ['super_admin','dealer_dashboard','flock_operator','duc_vault']) assert.ok(!tiles.has(id), id);
  const pos = view.SystemMenuTile(tiles.get('pos').props);
  pos.props.onClick();
  assert.equal(window.location.href, '/pos');
  assert.ok(requests.length && requests.every(id => id === 'shop'));
});

test('end of day is available to direct merchant owners and admins without a Reports Chip', async () => {
  for (const role of ['merchant_owner','merchant_admin']) {
    const {tiles}=await render({...owner,role});
    assert.equal(tiles.get('day_closeout')?.type, view.SystemMenuTile);
  }
  for (const patch of [{role:'cashier',permissions:['view_reports']},{is_impersonating:true},{demo_session:true},{status:'disabled'},{role:'super_admin'}]) {
    const {tiles}=await render({...owner,...patch},{cached:owner});
    assert.ok(!tiles.has('day_closeout'));
  }
});

test('optional Chips and provider availability still gate merchant-owner tiles', async () => {
  const {tiles} = await render({...owner,permissions:[],flock_operator:true}, {cached:owner});
  assert.equal(tiles.get('flock_operator')?.type, view.SystemMenuTile);
  for (const id of ['inventory','customers','reports','online_orders']) assert.equal(tiles.get(id)?.type, locked, id);
  for (const id of ['stripe_setup','paypal_setup','solana_pay_setup','moonpay_setup']) assert.ok(!tiles.has(id), id);
  assert.ok(tiles.has('opentill_payments'));
  const enabled = await render(owner, {features:['inventory'], enabled:['paypal','stripe','moonpay_commerce']});
  assert.equal(enabled.tiles.get('moonpay_setup')?.type, view.SystemMenuTile);
  assert.equal(enabled.tiles.get('moonpay_setup').props.item.path, 'OpenTILLPayments?tab=commerce');
  for (const id of ['inventory','paypal_setup','stripe_setup']) assert.equal(enabled.tiles.get(id)?.type, view.SystemMenuTile, id);
  assert.equal(enabled.tiles.get('reports')?.type, locked);
});

test('the third Selling tile opens in practice or read-only mode even if menu stats fail',async()=>{
  const preview={...owner,role:'merchant_admin',is_impersonating:true};
  for (const [user,options,badge] of [
    [{...preview,demo_session:true},{demo:true},'Demo'],[owner,{demo:true},'Demo'],
    [preview,{merchantFailed:true},'Read only'],[owner,{merchantFailed:true},null],
    [{...preview,demo_session:true},{merchantFailed:true},'Demo']
  ]) {
    const {screen,openDay}=await render(user,options);
    const selling=screen.props.visibleItems.filter(i=>i.category==='selling');
    assert.equal(selling[1].id,'orders');assert.equal(selling[2].id,'day_closeout');
    assert.equal(selling[2].badge,badge);
    const page=openDay();
    assert.equal(page.props.preview,badge!==null);
    assert.equal(page.props.merchantId,user.merchant_id);
  }
});

test('staff see only assigned core permissions even with a cached owner or platform admin', async () => {
  const staff = {...owner, id:'cashier',role:'cashier'};
  for (const permissions of [[], undefined, 'process_orders']) {
    const denied = await render({...staff,permissions}, {cached:owner});
    for (const id of [...core,'opentill_payments']) assert.ok(!denied.tiles.has(id), id);
  }
  const allowed = await render({...staff,permissions:['process_orders']}, {cached:{role:'super_admin'}});
  for (const id of ['pos','orders']) assert.equal(allowed.tiles.get(id)?.type, view.SystemMenuTile, id);
  for (const id of ['super_admin','settings','products','users','merchant_chips']) assert.ok(!allowed.tiles.has(id), id);
});

test('a cached owner never supplies a missing merchant or a signed-out identity', async () => {
  for (const user of [{...owner, merchant_id:null}, null]) {
    const {tiles, requests} = await render(user, {cached:owner});
    for (const id of [...core,'opentill_payments']) assert.ok(!tiles.has(id), id);
    assert.equal(requests.length, 0);
  }
  for (const user of [{...owner, status:'inactive'}, {...owner, is_impersonating:true}]) {
    const {tiles} = await render(user, {cached:owner});
    assert.ok(!tiles.has('pos'));
    assert.ok(!tiles.has('settings'));
  }
});

test('preview shows the merchant menu while platform administration stays role-specific', async () => {
  const admin = {id:'admin',role:'super_admin',status:'active'};
  const preview = {...admin,role:'merchant_admin',is_impersonating:true, merchant_id:'preview-shop'};
  const {tiles,requests} = await render(preview, {cached:admin});
  assert.equal(tiles.get('pos')?.type, view.SystemMenuTile);
  assert.ok(!tiles.has('super_admin'));
  assert.ok(requests.length && requests.every(id => id === preview.merchant_id));
  const platform = await render(admin, {cached:owner});
  assert.equal(platform.tiles.get('super_admin')?.type, view.SystemMenuTile);
  assert.ok(!platform.tiles.has('dealer_dashboard'));
});
