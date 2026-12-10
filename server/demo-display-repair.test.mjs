import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {generateCopy} from './marketing-routes.js';

test('Phantom connects only after a direct button click, with delayed provider injection',async()=>{
 const elements=Object.fromEntries(['#status','#error','#account','#approve','h1'].map(k=>[k,{disabled:true,textContent:'',insertAdjacentElement(){}}]));
 let handler,calls=0;
 const opener={postMessage(){}}, window={opener,addEventListener:(name,fn)=>handler=fn};
 const id='12345678-1234-1234-1234-123456789abc';
 vm.runInNewContext(readFileSync('public/wallet-auth-bridge.js','utf8'),{window,location:{origin:'https://main.opentill.io',hash:'#'+id},document:{querySelector:key=>elements[key],createElement:()=>({})},Date,TextEncoder,console,URL,Array});
 await handler({origin:'https://main.opentill.io',source:opener,data:{channel:'opentill-wallet-auth',requestId:id,type:'connect',purpose:'login'}});
 assert.equal(elements['#approve'].textContent,'Connect Phantom');
 window.phantom={solana:{connect:async()=>{calls++;return {publicKey:{toString:()=> 'test-account'}}},signMessage(){}}};
 assert.equal(calls,0);await elements['#approve'].onclick();assert.equal(calls,1);
});
test('marketing requires configuration and normalizes provider output',async()=>{
 const original=process.env.OPENAI_API_KEY,provider=process.env.MARKETING_AI_PROVIDER;
 process.env.MARKETING_AI_PROVIDER='openai';
 try {
  delete process.env.OPENAI_API_KEY;
  await assert.rejects(()=>generateCopy({topic:'POS'},'https://example.com'),{status:503});
  process.env.OPENAI_API_KEY='test-only';
  const draft=await generateCopy({topic:'POS'},'https://example.com',async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({title:'Title',body:'Body',hashtags:['POS',42]})}}]})}));
  assert.equal(draft.body,'Body');assert.deepEqual(draft.hashtags,['POS']);assert.equal(draft.call_to_action,'https://example.com');
  await assert.rejects(()=>generateCopy({topic:'POS'},'',async()=>({ok:false,status:429})),{status:429});
 }finally{if(provider===undefined)delete process.env.MARKETING_AI_PROVIDER;else process.env.MARKETING_AI_PROVIDER=provider;if(original===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=original;}
});
test('demo display link is per POS instance and merchant display keeps separate bootstrap',()=>{
 const pos=readFileSync('src/pages/POS.jsx','utf8'),display=readFileSync('src/pages/CustomerDisplay.jsx','utf8');
 assert.match(pos,/demoChannelId = useRef\(crypto.randomUUID\(\)\)/);
 assert.match(pos,/demo_channel=/);
 assert.match(display,/return <MerchantCustomerDisplay\/>/);
});

test('local generation is serialized and returns structured content',async()=>{
 const previous=process.env.MARKETING_AI_PROVIDER;
 process.env.MARKETING_AI_PROVIDER='ollama';
 let release;
 try {
  const pending=generateCopy({topic:'Draft'},'https://example.com',async(url,options)=>{
   assert.equal(url,'http://127.0.0.1:11434/api/chat');
   const body=JSON.parse(options.body);
   assert.equal(body.think,false);assert.equal(body.options.num_thread,2);
   await new Promise(resolve=>{release=resolve;});
   return {ok:true,json:async()=>({message:{content:JSON.stringify({title:'Draft',body:'Local content',hashtags:[]})}})};
  });
  await assert.rejects(()=>generateCopy({topic:'Draft'},'https://example.com'),{status:429});
  release();assert.equal((await pending).body,'Local content');
 } finally {if(previous===undefined)delete process.env.MARKETING_AI_PROVIDER;else process.env.MARKETING_AI_PROVIDER=previous;}
});

test('desktop Phantom login stays in a normal tab and preserves challenge context',async()=>{
 const {authenticatePhantomPopup}=await import('../src/lib/browserWalletLogin.js');
 const original=globalThis.window,stored=new Map();let destination;
 globalThis.window={navigator:{userAgent:'Chrome desktop'},sessionStorage:{setItem:(key,value)=>stored.set(key,JSON.parse(value))},location:{assign:url=>{destination=url;}}};
 try {
  authenticatePhantomPopup({purpose:'login'});
  assert.match(destination,/^\/wallet-auth-bridge.html#mobile:/);
  assert.equal([...stored.values()][0].purpose,'login');
 } finally {globalThis.window=original;}
});

