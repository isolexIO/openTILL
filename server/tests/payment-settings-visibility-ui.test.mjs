import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import vm from 'node:vm';

const component = name => Object.assign(() => null, { componentName: name });
const react = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
  Fragment: 'fragment', useState: value => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => {}, useRef: value => ({ current: value }),
};
function render(file, { props = {}, enabled = [], loading = false, error = false, setup = {}, queryLog = [] } = {}) {
  const gatewayState = { ready: !loading && !error, isLoading: loading, isError: error, enabled: id => !loading && !error && enabled.includes(id), refresh: () => {} };
  const modules = {
    react,
    '@/hooks/usePaymentGateways': { __esModule: true, default: () => gatewayState },
    '@/hooks/usePaymentAvailability': { usePaymentAvailability: () => ({ cardsAvailable: true, ebtAvailable: false }) },
    '@/components/ui/use-toast': { useToast: () => ({ toast: () => {} }) },
    '@/components/motherboard/useFeatureAccess': { useFeatureAccess: () => ({ hasAccess: true }) },
    '@tanstack/react-query': { useQueryClient: () => ({}), useQuery: options => { queryLog.push(options); return { data: setup, isLoading: false, isError: false }; } },
  };
  const source = transformSync(readFileSync(new URL('../../' + file, import.meta.url), 'utf8'), { loader: 'jsx', format: 'cjs' }).code;
  const module = { exports: {} };
  const require = name => modules[name] || new Proxy({ __esModule: true, default: component(name.split('/').at(-1)) }, { get: (value, key) => key in value ? value[key] : component(key) });
  vm.runInNewContext(source, { require, module, exports: module.exports, React: react, console });
  return module.exports.default(props);
}
function nodes(tree) { return !tree || typeof tree !== 'object' ? [] : [tree, ...(tree.children || []).flatMap(nodes)]; }
function text(tree) { return (tree?.children || []).map(child => typeof child === 'object' ? text(child) : String(child || '')).join(' '); }
const gate = 'src/components/payment/PaymentGatewaySettingsGate.jsx';

test('disabled or unchecked merchant gateways never mount their configuration form', () => {
  const child = { type: 'private-configuration', children: ['PRIVATE_FORM'] };
  for (const state of [{}, { enabled: ['paypal'], loading: true }, { enabled: ['paypal'], error: true }]) {
    const tree = render(gate, { ...state, props: { provider: 'paypal', children: child } });
    assert.doesNotMatch(text(tree), /PRIVATE_FORM/);
  }
});

test('enabled merchant settings and dedicated admin maintenance can render', () => {
  const child = { type: 'private-configuration', children: ['PRIVATE_FORM'] };
  assert.equal(render(gate, { enabled: ['paypal'], props: { provider: 'paypal', children: child } }), child);
  assert.equal(render(gate, { props: { provider: 'paypal', admin: true, children: child } }), child);
});

test('terminal selector omits disabled processors and falls back from a disabled saved preference', () => {
  const tree = render('src/components/payment/CardTerminalSetup.jsx', {
    enabled: ['north'], props: { merchantId: 'merchant-one' },
    setup: { provider: 'shift4', can_manage: true, gateways: [{ id: 'shift4', name: 'Shift4', enabled: false }, { id: 'north', name: 'North', enabled: true }, { id: 'cardpointe', name: 'CardPointe', enabled: false }] },
  });
  const options = nodes(tree).filter(node => node.props['aria-pressed'] !== undefined);
  assert.equal(options.length, 1);
  assert.match(text(options[0]), /North/);
  assert.equal(options[0].props['aria-pressed'], true);
  assert.doesNotMatch(text(tree), /Shift4|CardPointe/);
});

test('no enabled terminal gateway leaves application history available without fetching setup', () => {
  const queryLog = [];
  const tree = render('src/components/payment/CardTerminalSetup.jsx', { props: { merchantId: 'merchant-one' }, queryLog });
  assert.equal(queryLog[0].enabled, false);
  assert.equal(nodes(tree).filter(node => node.type?.componentName === 'CardApplications').length, 1);
  assert.equal(nodes(tree).filter(node => node.props['aria-pressed'] !== undefined).length, 0);
});

test('eligible US merchant can see openTILL PAY in the enabled terminal provider selector',()=>{
 const tree=render('src/components/payment/CardTerminalSetup.jsx',{enabled:['stripe'],props:{merchantId:'merchant-us'},setup:{provider:'stripe',can_manage:true,routing:{merchant_country:'US',stripe_terminal_ready:true},gateways:[{id:'stripe',name:'openTILL PAY',enabled:true}]}});
 const options=nodes(tree).filter(node=>node.props['aria-pressed']!==undefined);
 assert.equal(options.length,1);assert.match(text(options[0]),/openTILL PAY/);assert.equal(options[0].props['aria-pressed'],true);
});

test('legacy settings show only enabled gateway setup and hide inactive EBT fields', () => {
  const tree = render('src/components/settings/PaymentGatewaysTab.jsx', { enabled: ['solana_pay'], props: { gateways: {}, onUpdateGateways: () => {} } });
  assert.match(text(tree), /Configure Solana Pay/);
  assert.doesNotMatch(text(tree), /PayPal checkout|North credit|settled in USDC|Non-Integrated Card Terminal|EBT\/SNAP|Save Gateway Settings/);
});

test('openTILL PAY discovery requires enabled gateway and eligible merchant visibility',()=>{
 const file='src/components/settings/PaymentGatewaysTab.jsx';
 const props={gateways:{},onUpdateGateways:()=>{},stripeSetupAvailable:true};
 assert.match(text(render(file,{enabled:['stripe'],props})),/openTILL PAY/);
 assert.doesNotMatch(text(render(file,{props})),/openTILL PAY/);
 assert.doesNotMatch(text(render(file,{enabled:['stripe'],props:{...props,stripeSetupAvailable:false}})),/openTILL PAY/);
});

test('North disabled or history-only view retains records without channel setup', () => {
  const file = 'src/components/payment/NorthChannelSettings.jsx';
  assert.equal(render(file, { props: { merchantId: 'merchant-one' } }).props.historyOnly, true);
  assert.equal(render(file, { enabled: ['north'], props: { merchantId: 'merchant-one', historyOnly: true } }).props.historyOnly, true);
  assert.equal(render(file, { props: { merchantId: 'merchant-one', admin: true } }).props.historyOnly, false);
});
