import https from 'node:https';
import {lookup as dnsLookup} from 'node:dns/promises';
import {isIP} from 'node:net';

const MAX_BYTES=2_000_000,DEADLINE_MS=12_000;
const messages={FEED_URL_INVALID:'Public HTTPS feed URL required.',FEED_ADDRESS_BLOCKED:'The feed resolves to a private or reserved network address.',FEED_DNS_FAILED:'Feed DNS lookup failed.',FEED_TIMEOUT:'Feed request timed out.',FEED_ABORTED:'Feed request was cancelled.',FEED_HTTP_ERROR:'Feed server returned an unsuccessful response.',FEED_REDIRECT_BLOCKED:'Feed redirects are not followed. Save the final public HTTPS feed URL.',FEED_TOO_LARGE:'Feed exceeds the 2 MB download limit.',FEED_ENCODING_UNSUPPORTED:'Feed server must honor identity encoding.',FEED_RESPONSE_INVALID:'Feed server returned an invalid response.',FEED_FETCH_FAILED:'Feed download failed.'};
const failure=code=>Object.assign(new Error(messages[code]||messages.FEED_FETCH_FAILED),{code:Object.hasOwn(messages,code)?code:'FEED_FETCH_FAILED'});
export const blogFeedErrorMessage=error=>messages[error?.code]||'Feed import failed. Check the source and server configuration.';

export function isPublicFeedAddress(address){
  if(typeof address!=='string')return false;
  const value=address.toLowerCase(),family=isIP(value);
  if(family===4){
    const [a,b,c]=value.split('.').map(Number);
    return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0&&[0,2].includes(c)||b===88&&c===99)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
  }
  if(family!==6||value.includes('%'))return false;
  const [firstRaw,secondRaw]=value.split(':');
  const first=parseInt(firstRaw||'0',16),second=parseInt(secondRaw||'0',16);
  // Only global-unicast IPv6. Exclude transition/documentation/special-use
  // ranges; mapped IPv4, local, multicast and NAT64 addresses fail this range.
  return first>=0x2000&&first<=0x3fff&&first!==0x2002&&first!==0x3fff&&!(first===0x2001&&(second<0x0200||second===0x0db8));
}
function publicUrl(raw){
  let url;try{url=new URL(raw);}catch{throw failure('FEED_URL_INVALID');}
  if(url.protocol!=='https:'||url.username||url.password||url.port&&url.port!=='443'||!url.hostname||url.hostname.length>253||/[\[\]]/.test(url.hostname)||isIP(url.hostname))throw failure('FEED_URL_INVALID');
  url.hash='';return url;
}
function withAbort(promise,signal){
  if(!signal)return promise;
  if(signal.aborted)return Promise.reject(failure('FEED_ABORTED'));
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(failure('FEED_ABORTED'));
    signal.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}
async function verifiedAddresses(url,lookupImpl,signal){
  if(signal?.aborted)throw failure('FEED_ABORTED');
  let addresses;try{addresses=await withAbort(lookupImpl(url.hostname,{all:true,verbatim:true}),signal);}catch(error){if(signal?.aborted)throw failure('FEED_ABORTED');throw failure('FEED_DNS_FAILED');}
  if(!Array.isArray(addresses)||addresses.length===0||addresses.length>32||addresses.some(item=>!isPublicFeedAddress(item?.address)||Number(item.family)!==isIP(item.address)))throw failure('FEED_ADDRESS_BLOCKED');
  return addresses;
}
export async function validatePublicFeedUrl(raw,{lookupImpl=dnsLookup,signal}={}){
  const url=publicUrl(raw),controller=new AbortController();let timedOut=false;
  const abort=()=>controller.abort();if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},DEADLINE_MS);
  try{await verifiedAddresses(url,lookupImpl,controller.signal);return url.href;}
  catch(error){if(timedOut)throw failure('FEED_TIMEOUT');throw error;}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}

// Resolve once, validate every returned address, then pin this request's DNS
// lookup to the chosen public address. HTTPS still validates the original host.
export async function fetchPinnedBlogFeed(raw,{signal,lookupImpl=dnsLookup,requestImpl=https.request,maxBytes=MAX_BYTES,timeoutMs=DEADLINE_MS}={}){
  if(!Number.isInteger(maxBytes)||maxBytes<1||maxBytes>MAX_BYTES||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>DEADLINE_MS)throw failure('FEED_RESPONSE_INVALID');
  const url=publicUrl(raw),controller=new AbortController();let timedOut=false;
  const abort=()=>controller.abort();if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  try{
    const addresses=await verifiedAddresses(url,lookupImpl,controller.signal),chosen=addresses[0];
    if(controller.signal.aborted)throw failure('FEED_ABORTED');
    return await new Promise((resolve,reject)=>{
      let request,response,settled=false,size=0;const chunks=[];
      const fail=code=>{if(settled)return;settled=true;reject(failure(code));response?.destroy();request?.destroy();};
      const onAbort=()=>fail(timedOut?'FEED_TIMEOUT':'FEED_ABORTED');
      controller.signal.addEventListener('abort',onAbort,{once:true});
      const cleanup=()=>controller.signal.removeEventListener('abort',onAbort);
      try{
        request=requestImpl(url,{method:'GET',agent:false,autoSelectFamily:false,servername:url.hostname,rejectUnauthorized:true,signal:controller.signal,
          headers:{'User-Agent':'openTILL-News/1.0','Accept':'application/rss+xml, application/atom+xml, application/xml, text/xml','Accept-Encoding':'identity'},
          lookup(hostname,options,callback){
            if(hostname!==url.hostname)return callback(failure('FEED_ADDRESS_BLOCKED'));
            if(options?.all)return callback(null,[{address:chosen.address,family:chosen.family}]);
            callback(null,chosen.address,chosen.family);
          },
        },res=>{
          response=res;
          if(settled){res.destroy();return;}
          res.once('error',()=>{cleanup();fail('FEED_FETCH_FAILED');});
          res.once('aborted',()=>{cleanup();fail('FEED_FETCH_FAILED');});
          const status=Number(res.statusCode);
          if(status>=300&&status<400){cleanup();fail('FEED_REDIRECT_BLOCKED');return;}
          if(!Number.isInteger(status)||status<200||status>299){cleanup();fail('FEED_HTTP_ERROR');return;}
          const length=res.headers?.['content-length'];
          if(length!==undefined&&(!/^\d+$/.test(String(length))||Number(length)>maxBytes)){cleanup();fail(/^\d+$/.test(String(length))?'FEED_TOO_LARGE':'FEED_RESPONSE_INVALID');return;}
          const encoding=String(res.headers?.['content-encoding']||'identity').toLowerCase();
          if(encoding!=='identity'){cleanup();fail('FEED_ENCODING_UNSUPPORTED');return;}
          res.on('data',chunk=>{if(settled)return;const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=bytes.length;if(size>maxBytes){cleanup();fail('FEED_TOO_LARGE');return;}chunks.push(bytes);});
          res.once('end',()=>{cleanup();if(settled)return;settled=true;resolve(new Response(Buffer.concat(chunks,size),{status:200,headers:{'Content-Type':'application/xml'}}));});
        });
        request.once('error',()=>{cleanup();fail(controller.signal.aborted?(timedOut?'FEED_TIMEOUT':'FEED_ABORTED'):'FEED_FETCH_FAILED');});
        if(controller.signal.aborted)onAbort();else request.end();
      }catch{cleanup();fail('FEED_FETCH_FAILED');}
    });
  }catch(error){if(timedOut)throw failure('FEED_TIMEOUT');if(controller.signal.aborted)throw failure('FEED_ABORTED');throw Object.hasOwn(messages,error?.code)?error:failure('FEED_FETCH_FAILED');}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}

export async function readBoundedBlogFeed(response,{maxBytes=MAX_BYTES}={}){
  if(!Number.isInteger(maxBytes)||maxBytes<1||maxBytes>MAX_BYTES)throw failure('FEED_RESPONSE_INVALID');
  if(!response?.ok||!response.body?.getReader)throw failure('FEED_RESPONSE_INVALID');
  const declared=response.headers?.get('content-length');
  if(declared!==null&&declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>maxBytes)){
    await response.body.cancel().catch(()=>{});throw failure(/^\d+$/.test(declared)?'FEED_TOO_LARGE':'FEED_RESPONSE_INVALID');
  }
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel().catch(()=>{});throw failure('FEED_TOO_LARGE');}chunks.push(value);}return Buffer.concat(chunks,size).toString('utf8');}
  finally{reader.releaseLock();}
}
