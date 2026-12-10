import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {authenticatePhantomPopup} from '../../src/lib/browserWalletLogin.js';
const source=fs.readFileSync(new URL('../../public/wallet-auth-bridge.js',import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('mobile Phantom navigates in the same tab and preserves activation context without a popup',()=>{
 const saved=new Map();let target,opened=0;
 globalThis.window={navigator:{userAgent:'Android Phantom'},sessionStorage:{setItem:(k,v)=>saved.set(k,v)},location:{assign:url=>{target=url;}},open:()=>{opened++;}};
 try{
  authenticatePhantomPopup({purpose:'activate',invitation:'invitation',termsAcceptance:{version:'1'}});
  assert.match(target,/^\/wallet-auth-bridge\.html#mobile:/);assert.equal(opened,0);
  const stored=JSON.parse([...saved.values()][0]);assert.equal(stored.invitation,'invitation');assert.equal(stored.purpose,'activate');assert.equal(stored.termsAcceptance.version,'1');
 }finally{delete globalThis.window;}
});
function bridge({expired=false,denied=false,desktop=false,purpose='login',linkedWallet=false}={}){
 const requestId='11111111-1111-4111-8111-111111111111',contextKey='opentill_phantom_auth_'+requestId;
 const session=new Map([[contextKey,JSON.stringify({purpose,createdAt:Date.now()-(expired?700000:0)})]]),local=new Map(),elements=new Map(),calls=[];
 let destination,address='wallet',connected=0,signed=0,disconnected=0,listener;const messages=[];
 const opener=desktop?{postMessage:data=>messages.push(data)}:null;
 const provider={isConnected:linkedWallet,publicKey:{toString:()=>address},disconnect:async()=>{disconnected++;provider.isConnected=false;},connect:async()=>{connected++;return {publicKey:provider.publicKey};},signMessage:async()=>{signed++;return {signature:new Uint8Array(64)};}};
 const storage=map=>({getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)});
 const location={origin:'https://main.opentill.io',hash:'#'+(desktop?'':'mobile:')+requestId,replace:p=>{destination=p;}};
 const element=()=>({textContent:'',disabled:true,hidden:false,adjacent:[],insertAdjacentElement(position,value){this.adjacent.push({position,value});}});
 const document={createElement:()=>element(),querySelector:key=>{if(!elements.has(key))elements.set(key,element());return elements.get(key);}};
 const fetch=async(path,request)=>{const body=JSON.parse(request.body);calls.push({path,body});return {ok:!(denied&&path.endsWith('verify')),json:async()=>path.endsWith('challenge')?{nonce:'server-nonce',message:'server challenge'}:denied?{error:'Wallet not linked'}:{success:true,user:{role:'merchant_owner'},token:'server-token'}};};
 vm.runInNewContext(source,{window:{opener,phantom:{solana:provider},addEventListener(_name,fn){listener=fn;}},location,document,sessionStorage:storage(session),localStorage:storage(local),fetch,TextEncoder,Uint8Array,Date,JSON,Number,Array,Error});
 return {calls,session,local,elements,contextKey,messages,click:()=>elements.get('#approve').onclick(),emit:(data,origin=location.origin,source=opener)=>listener({source,origin,data:{channel:'opentill-wallet-auth',requestId,...data}}),get destination(){return destination;},get connected(){return connected;},get disconnected(){return disconnected;},get signed(){return signed;},change:()=>{address='another-wallet';}};
}
test('mobile bridge waits for separate connection and signing taps and stores only a server-verified session',async()=>{
 const b=bridge();await tick();assert.equal(b.connected,0);assert.equal(b.calls.length,0);assert.equal(b.elements.get('#approve').textContent,'Connect Phantom');assert.equal(b.session.has(b.contextKey),false);
 await b.click();assert.equal(b.connected,1);assert.equal(b.signed,0);assert.equal(b.calls.length,1);assert.equal(b.local.size,0);assert.equal(b.elements.get('#approve').textContent,'Approve in Phantom');
 await b.click();assert.equal(b.calls[1].body.nonce,'server-nonce');assert.equal(b.local.get('opentill_access_token'),'server-token');assert.equal(b.destination,'/SystemMenu');
});
test('rejected mobile proof never creates a login session',async()=>{
 const b=bridge({denied:true});await b.click();await b.click();assert.equal(b.local.has('opentill_access_token'),false);assert.equal(b.destination,undefined);assert.match(b.elements.get('#error').textContent,/not linked/);
});
test('expired context and account changes cannot sign or verify',async()=>{
 const expired=bridge({expired:true});await tick();await expired.click();assert.equal(expired.connected,0);assert.equal(expired.calls.length,0);assert.equal(expired.signed,0);assert.equal(expired.local.size,0);
 const changed=bridge();await changed.click();changed.change();await changed.click();assert.equal(changed.signed,0);assert.equal(changed.calls.length,1);assert.equal(changed.local.size,0);
});
test('desktop bridge retains origin-checked popup signing without storing a session in the child',async()=>{
 const b=bridge({desktop:true});assert.equal(b.messages[0].type,'ready');
 await b.emit({type:'connect',purpose:'login'},'https://evil.example');assert.equal(b.connected,0);
 await b.emit({type:'connect',purpose:'login'},'https://main.opentill.io',{});assert.equal(b.elements.get('#approve').disabled,true);
 await b.emit({type:'connect',purpose:'login',requestId:'other-request'});assert.equal(b.elements.get('#approve').disabled,true);
 await b.emit({type:'connect',purpose:'login'});assert.equal(b.connected,0);assert.equal(b.messages.length,1);
 await b.click();assert.equal(b.messages[1].type,'connected');assert.equal(b.signed,0);
 await b.emit({type:'challenge',address:'wallet',nonce:'parent-nonce',message:'parent challenge'});
 await b.click();assert.equal(b.messages[2].type,'proof');assert.equal(b.messages[2].nonce,'parent-nonce');assert.equal(b.local.size,0);assert.equal(b.calls.length,0);
});
test('signup requests a fresh wallet connection; routine login preserves an existing connection',async()=>{
 const signup=bridge({purpose:'signup',linkedWallet:true});assert.equal(signup.connected,0);await signup.click();assert.equal(signup.disconnected,1);assert.equal(signup.connected,1);assert.equal(signup.calls[0].body.purpose,'signup');
 const login=bridge({linkedWallet:true});assert.equal(login.connected,0);await login.click();assert.equal(login.disconnected,0);assert.equal(login.connected,1);
});
test('a selected signup wallet cannot be replaced by Phantom’s previously connected account',async()=>{
 const wrong=bridge({desktop:true,linkedWallet:true});
 await wrong.emit({type:'connect',purpose:'signup',expectedAddress:'new-wallet'});
 await wrong.click();assert.equal(wrong.disconnected,0);assert.match(wrong.elements.get('#error').textContent,/different wallet/);assert.equal(wrong.messages.length,1);assert.equal(wrong.messages[0].type,'ready');assert.equal(wrong.signed,0);assert.equal(wrong.calls.length,0);assert.equal(wrong.local.size,0);
 const matching=bridge({desktop:true,linkedWallet:true});await matching.emit({type:'connect',purpose:'signup',expectedAddress:'wallet'});
 await matching.click();assert.equal(matching.disconnected,0);assert.equal(matching.messages[1].type,'connected');
});
