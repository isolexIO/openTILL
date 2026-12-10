import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {isPublicFeedAddress,validatePublicFeedUrl,fetchPinnedBlogFeed,readBoundedBlogFeed,blogFeedErrorMessage} from '../blog-feed-fetch.js';

const publicDNS=async()=>[{address:'93.184.216.34',family:4}];
function transport({status=200,headers={},chunks=['<rss/>'],hang=false,onOptions=()=>{}}={}){
  const state={calls:0,destroyed:false};
  const requestImpl=(url,options,callback)=>{
    state.calls++;state.url=url;onOptions(options,url);
    const request=new EventEmitter();request.destroy=()=>{state.destroyed=true;state.response?.destroy();};
    request.end=()=>queueMicrotask(()=>{
      const response=new PassThrough();response.statusCode=status;response.headers=headers;state.response=response;callback(response);
      if(hang||response.destroyed)return;
      for(const chunk of chunks){if(response.destroyed)break;response.write(chunk);}if(!response.destroyed)response.end();
    });return request;
  };
  return {requestImpl,state};
}

test('feed addresses exclude private, local, mapped, transition, multicast and reserved ranges',()=>{
  for(const address of ['127.0.0.1','10.1.2.3','0.0.0.0','169.254.169.254','172.16.0.1','172.31.255.255','192.168.1.1','100.64.0.1','198.18.0.1','192.0.2.1','198.51.100.1','203.0.113.1','224.0.0.1','255.255.255.255','::','::1','::ffff:127.0.0.1','::ffff:7f00:1','fc00::1','FD00::1','fe80::1','ff02::1','64:ff9b::a00:1','2001:db8::1','2001::1','2002:7f00:1::1','3fff::1','not-an-ip'])assert.equal(isPublicFeedAddress(address),false,address);
  for(const address of ['93.184.216.34','8.8.8.8','1.1.1.1','2606:4700:4700::1111','2001:4860:4860::8888'])assert.equal(isPublicFeedAddress(address),true,address);
});

test('feed URL validation excludes credentials, literals, non-HTTPS ports and mixed DNS',async()=>{
  for(const url of ['file:///etc/passwd','http://publisher.example/rss','https://name:secret@publisher.example/rss','https://127.0.0.1/rss','https://[::1]/rss','https://publisher.example:444/rss'])await assert.rejects(validatePublicFeedUrl(url,{lookupImpl:publicDNS}),{code:'FEED_URL_INVALID'});
  await assert.rejects(validatePublicFeedUrl('https://publisher.example/rss',{lookupImpl:async()=>[...(await publicDNS()),{address:'10.0.0.1',family:4}]}),{code:'FEED_ADDRESS_BLOCKED'});
  assert.equal(await validatePublicFeedUrl('https://publisher.example/rss#fragment',{lookupImpl:publicDNS}),'https://publisher.example/rss');
});

test('TLS requests retain hostname verification and pin a single validated DNS snapshot',async()=>{
  let lookups=0;const observed=[];
  const {requestImpl,state}=transport({onOptions:(options,url)=>{
    assert.equal(url.hostname,'publisher.example');assert.equal(options.servername,'publisher.example');assert.equal(options.rejectUnauthorized,true);assert.equal(options.agent,false);assert.equal(options.headers['Accept-Encoding'],'identity');
    options.lookup('publisher.example',{},(error,address,family)=>{assert.ifError(error);observed.push({address,family});});
    options.lookup('publisher.example',{all:true},(error,addresses)=>{assert.ifError(error);observed.push(...addresses);});
  }});
  const response=await fetchPinnedBlogFeed('https://publisher.example/rss',{lookupImpl:async()=>{lookups++;return lookups===1?publicDNS():[{address:'127.0.0.1',family:4}];},requestImpl});
  assert.equal(await response.text(),'<rss/>');assert.equal(lookups,1);assert.equal(state.calls,1);
  assert.deepEqual(observed,[{address:'93.184.216.34',family:4},{address:'93.184.216.34',family:4}]);
});

test('private DNS never reaches the transport',async()=>{
  const {requestImpl,state}=transport();await assert.rejects(fetchPinnedBlogFeed('https://publisher.example/rss',{lookupImpl:async()=>[{address:'169.254.169.254',family:4}],requestImpl}),{code:'FEED_ADDRESS_BLOCKED'});assert.equal(state.calls,0);
});

test('streaming cap cancels chunked and lying-length responses before unbounded buffering',async()=>{
  for(const headers of [{},{'content-length':'1'}]){
    const {requestImpl,state}=transport({headers,chunks:[Buffer.alloc(4),Buffer.alloc(4)]});
    await assert.rejects(fetchPinnedBlogFeed('https://publisher.example/rss',{lookupImpl:publicDNS,requestImpl,maxBytes:5}),{code:'FEED_TOO_LARGE'});
    assert.equal(state.destroyed,true);assert.equal(state.response.destroyed,true);
  }
  const oversized=transport({headers:{'content-length':'999999999'},chunks:[]});
  await assert.rejects(fetchPinnedBlogFeed('https://publisher.example/rss',{lookupImpl:publicDNS,requestImpl:oversized.requestImpl}),{code:'FEED_TOO_LARGE'});assert.equal(oversized.state.destroyed,true);
});

test('redirects, failed responses and compression are rejected rather than followed/decompressed',async()=>{
  for(const [options,code] of [[{status:302,headers:{location:'http://127.0.0.1/private'}},'FEED_REDIRECT_BLOCKED'],[{status:500},'FEED_HTTP_ERROR'],[{headers:{'content-encoding':'gzip'}},'FEED_ENCODING_UNSUPPORTED'],[{headers:{'content-length':'broken'}},'FEED_RESPONSE_INVALID']]){
    const {requestImpl,state}=transport(options);await assert.rejects(fetchPinnedBlogFeed('https://publisher.example/rss',{lookupImpl:publicDNS,requestImpl}),{code});assert.equal(state.calls,1);assert.equal(state.destroyed,true);
  }
});

test('deadline bounds DNS and an unfinished response',async()=>{
  const noNetwork=transport();await assert.rejects(fetchPinnedBlogFeed('https://publisher.example/rss',{lookupImpl:()=>new Promise(()=>{}),requestImpl:noNetwork.requestImpl,timeoutMs:10}),{code:'FEED_TIMEOUT'});assert.equal(noNetwork.state.calls,0);
  const hung=transport({hang:true});await assert.rejects(fetchPinnedBlogFeed('https://publisher.example/rss',{lookupImpl:publicDNS,requestImpl:hung.requestImpl,timeoutMs:10}),{code:'FEED_TIMEOUT'});assert.equal(hung.state.destroyed,true);
});

test('abort is propagated without network after pre-abort and destroys an active request',async()=>{
  const before=new AbortController();before.abort();let dnsCalls=0;const first=transport();
  await assert.rejects(fetchPinnedBlogFeed('https://publisher.example/rss',{signal:before.signal,lookupImpl:async()=>{dnsCalls++;return publicDNS();},requestImpl:first.requestImpl}),{code:'FEED_ABORTED'});assert.equal(dnsCalls,0);assert.equal(first.state.calls,0);
  const active=new AbortController(),second=transport({hang:true,onOptions:()=>queueMicrotask(()=>active.abort())});
  await assert.rejects(fetchPinnedBlogFeed('https://publisher.example/rss',{signal:active.signal,lookupImpl:publicDNS,requestImpl:second.requestImpl}),{code:'FEED_ABORTED'});assert.equal(second.state.destroyed,true);
});

test('bounded Response reader cancels excessive bodies and never falls back to response.text()',async()=>{
  let cancelled=false;const response=new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array(4));controller.enqueue(new Uint8Array(4));},cancel(){cancelled=true;}}));
  await assert.rejects(readBoundedBlogFeed(response,{maxBytes:5}),{code:'FEED_TOO_LARGE'});assert.equal(cancelled,true);
  await assert.rejects(readBoundedBlogFeed({ok:true,text:()=>{throw Error('text must not be called');}}),{code:'FEED_RESPONSE_INVALID'});
  assert.equal(await readBoundedBlogFeed(new Response('<rss/>')),'<rss/>');
});

test('stored error text comes only from fixed messages, never a provider error or URL',()=>{
  assert.ok(!blogFeedErrorMessage(new Error('https://secret.invalid/?api-key=PRIVATE')).includes('PRIVATE'));
  assert.match(blogFeedErrorMessage({code:'FEED_TOO_LARGE',message:'PRIVATE'}),/2 MB/);
});
