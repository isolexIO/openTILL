import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';

// Render the component tree with its effects paused: no RPC, PIN or signing API
// is called. Named state overrides exercise the two real conditional UI paths.
const original = readFileSync(new URL('../../src/components/portal/CustomerInlineWallet.jsx', import.meta.url), 'utf8');
const instrumented = original.replace(/const \[(\w+),\s*(\w+)\]\s*=\s*useState\((.*)\);/g, (_, name, setter, initial) => `const [${name}, ${setter}] = useState(${initial}, '${name}');`);
const compiled = transformSync(instrumented, {loader:'jsx',format:'cjs'}).code;
function render(overrides = {}, connected = {address:'external-address',name:'Jupiter'}) {
  const state = {loading:false,...overrides};
  const component = name => Object.assign(() => null, {componentName:name});
  const react = {
    createElement:(type,props,...children) => ({type,props:props || {},children:children.flat(Infinity)}),
    Fragment:'fragment',
    useState:(initial,name) => [Object.hasOwn(state,name) ? state[name] : initial, () => {}],
    useEffect:() => {},useCallback:fn => fn,useMemo:fn => fn(),useRef:value => ({current:value}),
  };
  const module = {exports:{}};
  const modules = {
    react,
    '@/lib/useConnectedSolanaWallet': {useConnectedSolanaWallet:()=>connected},
    '@/components/ui/use-toast': {useToast:()=>({toast:()=>{}})},
    '@/lib/smpfRpc': {getNetworkRpcList:()=>['https://rpc.invalid']},
  };
  const require = name => modules[name] || new Proxy({__esModule:true,default:component(name.split('/').at(-1))}, {get:(value,key)=>key in value ? value[key] : component(key)});
  vm.runInNewContext(compiled, {require,module,exports:module.exports,window:{location:{search:''}},URLSearchParams,console});
  return module.exports.default({customerKey:'customer@example.test',customerId:'customer-1',sessionPin:'test-only'});
}
function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...(tree.children || []).flatMap(nodes)];
}
function components(tree,name) { return nodes(tree).filter(n=>n.type?.componentName === name); }
function text(tree) { return (tree?.children || []).map(child=>typeof child === 'object' ? text(child) : String(child || '')).join(' '); }

test('customer can select connected wallet before creating any SMPF wallet', () => {
  const tree = render({source:'connected'});
  assert.equal(components(tree,'WalletSourceSwitch').length,1);
  assert.equal(components(tree,'TokensTab')[0].props.address,'external-address');
  assert.equal(components(tree,'GenerationScreen').length,0);
  assert.equal(components(tree,'SendScreen').length,0);
  assert.equal(components(tree,'WalletTransferPanel').length,0);
  assert.match(text(tree),/Open Jupiter to send SOL or tokens/);
});

test('connected mode cannot use a saved SMPF signer or account reward/funding flow', () => {
  const tree = render({source:'connected',smpfAddress:'smpf-address',wallet:{address:'smpf-address'},showSend:true,showDispenser:true,showAdvertising:true,showTransfer:true});
  for (const name of ['SendScreen','WalletTransferPanel','SMPFDispenserPanel','SignupBonusWalletCard','MoonPayRamps','AdCampaignPanel']) assert.equal(components(tree,name).length,0,name);
  assert.equal(components(tree,'TokensTab')[0].props.address,'external-address');
});

test('SMPF view retains its own address and requires a local key for sending', () => {
  const readonly = render({smpfAddress:'smpf-address',wallet:null});
  assert.equal(components(readonly,'TokensTab')[0].props.address,'smpf-address');
  assert.equal(components(readonly,'SendScreen').length,0);
  assert.match(text(readonly),/Restore this SMPF wallet on this device before sending/);
  const local = render({smpfAddress:'smpf-address',wallet:{address:'smpf-address'}});
  assert.equal(components(local,'SendScreen')[0].props.address,'smpf-address');
});

test('a switched wallet never displays the previous wallet balance', () => {
  const tree = render({source:'connected',smpfAddress:'smpf-address',solBalance:123,solBalanceAddress:'smpf-address',ducBalance:500,ducBalanceAddress:'smpf-address'});
  assert.equal(components(tree,'TokensTab')[0].props.ducBalance,null);
  assert.doesNotMatch(text(tree),/123\.0000|500\.00/);
});

test('receive QR is hidden immediately after the connected account changes', () => {
  const tree = render({source:'connected',qr:{address:'old-address',url:'data:image/png;base64,old'},showReceive:true});
  assert.equal(nodes(tree).filter(n=>n.type === 'img' && n.props.alt === 'Wallet QR').length,0);
  const current = render({source:'connected',qr:{address:'external-address',url:'data:image/png;base64,current'},showReceive:true});
  assert.equal(nodes(current).find(n=>n.type === 'img' && n.props.alt === 'Wallet QR').props.src,'data:image/png;base64,current');
});

test('connected wallet reads mainnet while SMPF retains its selected network', () => {
  const connected = render({source:'connected',walletSettings:{default_network:'devnet'}});
  assert.equal(components(connected,'TokensTab')[0].props.settings.default_network,'mainnet');
  const local = render({smpfAddress:'smpf-address',walletSettings:{default_network:'devnet'}});
  assert.equal(components(local,'TokensTab')[0].props.settings.default_network,'devnet');
});
