import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';
import {authDestination} from '../../src/lib/authDestination.js';

const source = readFileSync(new URL('../../src/pages/CustomerPortal.jsx',import.meta.url),'utf8');
const compiled = transformSync(source,{loader:'jsx',format:'cjs'}).code;
const flush = () => new Promise(resolve=>setImmediate(resolve));
const account = {id:'wallet-user',role:'customer'};
const customer = {id:'rewards-id',email:'member@example.test',name:'Pat Shopper'};
const rewards = {success:true,customer,orders:[]};
const flatten = tree => tree && typeof tree==='object' ? [tree,...tree.children.flatMap(flatten)] : [];
const words = tree => tree && typeof tree==='object' ? tree.children.map(words).join(' ') : String(tree || '');

// Exercise the actual event handlers and effects without a browser extension,
// a connected wallet or an external account.
function portal({user=account,search='',responses={}}={}) {
  const hooks=[], pending=[], calls=[], logout=[], redirects=[], events={};
  let cursor=0, tree, cleared=0;
  const React={
    createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
    Fragment:'Fragment',
    useState(value){
      const i=cursor++;
      if(!(i in hooks)) hooks[i]=value;
      return [hooks[i],next=>{hooks[i]=typeof next==='function'?next(hooks[i]):next;}];
    },
    useRef(value){const i=cursor++;return hooks[i]??={current:value};},
    useCallback(fn){const i=cursor++;return hooks[i]??=fn;},
    useEffect(fn,deps){
      const i=cursor++, old=hooks[i];
      if(!old||deps.some((dep,index)=>dep!==old.deps[index])){
        old?.cleanup?.();
        hooks[i]={deps};
        pending.push(()=>{hooks[i].cleanup=fn();});
      }
    },
  };
  const invoke=async (name,body)=>{
    calls.push([name,JSON.parse(JSON.stringify(body))]);
    const reply=responses[body.action] ?? (name==='manageCustomerPortal'?{success:true}:rewards);
    if(reply instanceof Error)throw reply;
    return {data:await reply};
  };
  const window={
    location:{search,replace:url=>redirects.push(url),reload:()=>redirects.push('reload')},
    addEventListener:(name,fn)=>{events[name]=fn;},removeEventListener:name=>{delete events[name];},
  };
  const modules={
    react:React,
    '@/api/openTILLClient':{openTILL:{functions:{invoke}}},
    '@/lib/AuthContext':{useAuth:()=>({user,logout:redirect=>logout.push(redirect)})},
    '@/lib/i18n/useLanguage':{useLanguage:()=>({t:key=>key})},
    '@/lib/authDestination':{authDestination},
    '@/lib/smpfWalletStore':{clearSession:()=>cleared++},
    '@/lib/referralEntry':{removeSignupReferral:()=>{}},
    '@/components/ui/use-toast':{useToast:()=>({toast:()=>{}})},
    '@/utils':{createPageUrl:name=>'/'+name},
  };
  const module={exports:{}};
  const require=name=>modules[name]||new Proxy({__esModule:true,default:name.split('/').at(-1)},{get:(obj,key)=>obj[key]??String(key)});
  vm.runInNewContext(compiled,{module,exports:module.exports,require,React,URLSearchParams,window,setTimeout:()=>0,clearTimeout(){}});
  const session=module.exports.default();
  function render(){
    cursor=0;
    tree=session.type(session.props);
    while(pending.length)pending.shift()();
    return words(tree);
  }
  function find(check){return flatten(tree).find(check);}
  render();
  return {calls,logout,redirects,events,render,find,get cleared(){return cleared;},
    click(label){find(n=>n.type==='button'&&words(n).includes(label)).props.onClick();render();},
    enter(id,value){find(n=>n.props.id===id).props.onChange({target:{value}});render();},
    async submit(){await find(n=>n.type==='form').props.onSubmit();await flush();return render();},
  };
}

test('linked wallet opens rewards directly, sends no PIN and signs out of the platform',async()=>{
  const page=portal();
  await flush();
  assert.match(page.render(),/Hey Pat/);
  assert.deepEqual(page.calls,[
    ['customerAuth',{action:'wallet_login'}],
    ['manageCustomerPortal',{action:'get_portal_data',customer_id:customer.id}],
  ]);
  page.click('My wallet');
  const wallet=page.find(n=>n.type==='CustomerInlineWallet');
  assert.equal(wallet.props.customerKey,customer.email);
  assert.equal(wallet.props.sessionPin,undefined);
  page.click('Back to customer portal');
  page.click('Sign out');
  assert.deepEqual(page.logout,[false]);
  assert.equal(page.cleared,1);
  assert.doesNotMatch(page.render(),/Hey Pat/);
});

test('wallet links to an existing rewards account only after explicit PIN verification or code setup',async()=>{
  for(const setup of [false,true]){
    const page=portal({responses:{
      wallet_login:{success:true,requires_link:true,identifier:customer.email,wallet_address:'abcdef1234567890'},
      lookup:setup?{success:true,verification_code_sent:true}:{success:true,pin_set:true},
    }});
    await flush();
    assert.match(page.render(),/Link your wallet/);
    assert.equal(page.calls.length,1);
    assert.equal(page.find(n=>n.props.id==='customer-identifier'),undefined);
    assert.match(await page.submit(),/Link wallet and sign in/);
    if(setup)page.enter('customer-code','123456');
    page.enter('customer-pin','6248');
    assert.match(await page.submit(),/Hey Pat/);
    assert.deepEqual(page.calls.map(([,body])=>body.action),[
      'wallet_login','lookup',...(setup?['set_pin']:[]),'link_wallet_customer','get_portal_data',
    ]);
    assert.deepEqual(page.calls.at(-2)[1],{action:'link_wallet_customer',identifier:customer.email,pin:'6248'});
    assert.equal('pin' in page.calls.at(-1)[1],false);
  }
});

test('guest PIN access remains separate from wallet onboarding and retains scoped PIN authentication',async()=>{
  const page=portal({user:null,responses:{lookup:{success:true,pin_set:true}}});
  assert.equal(page.calls.length,0);
  page.click('Use email or phone and PIN');
  page.enter('customer-identifier',customer.email);
  await page.submit();
  page.enter('customer-pin','6248');
  assert.match(await page.submit(),/Hey Pat/);
  assert.deepEqual(page.calls.map(([,body])=>body.action),['lookup','login','get_portal_data']);
  assert.equal(page.calls.at(-1)[1].pin,'6248');
});

test('wallet return keeps only the customer restore target and respects other account roles',()=>{
  const address='11111111111111111111111111111111';
  const page=portal({user:null,search:'?wallet=restore&address='+address+'&returnTo=https://invalid.example'});
  page.click('Sign in with wallet');
  const login=page.find(n=>n.type==='WalletLogin');
  login.props.onSuccess(account);
  login.props.onSuccess({role:'merchant_owner'});
  assert.deepEqual(page.redirects,['/CustomerPortal?wallet=restore&address='+address,'/SystemMenu']);
});

test('invalid and stale wallet sessions cannot display a previous customer or load its merchants',async()=>{
  const failed=portal({responses:{wallet_login:new Error('Sign in again')}});
  await flush();
  assert.match(failed.render(),/Sign in again/);
  assert.equal(failed.calls.length,1);
  let resolve;
  const page=portal({responses:{wallet_login:new Promise(done=>{resolve=done;})}});
  page.events.storage({key:'opentill_access_token'});
  resolve(rewards);
  await flush();
  assert.equal(page.cleared,1);
  assert.deepEqual(page.redirects,['reload']);
  assert.doesNotMatch(page.render(),/Hey Pat/);
  assert.equal(page.calls.length,1);
});
