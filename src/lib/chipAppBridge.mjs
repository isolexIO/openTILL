import {normalizeChipApp} from '../../shared/chip-app-policy.js';
export const CHIP_APP_NAMESPACE = 'opentill-chip';
export const CHIP_APP_VERSION = 1;
export const CHIP_STORAGE_MAX_BYTES = 65536;
export const CHIP_SERVICE_MAX_BYTES = 32768;
const socialOperations = ['state','save','cancel','retry','resolve'];
const ownObject = value => value && Object.prototype.toString.call(value) === '[object Object]';
const platformHost = host => ['opentill.io','opentill.app'].some(domain => host === domain || host.endsWith('.'+domain));

export function checkedChipRuntime(runtime, parentOrigin) {
  const url = new URL(runtime?.app?.url || '');
  const managed=runtime?.app?.type==='platform';
  let app=runtime.app;
  if(managed){
    app={...runtime.app,...normalizeChipApp(runtime.app)};
    if(runtime.app.origin!=='null'||!['https://main.opentill.io','https://node1.opentill.io'].includes(parentOrigin))throw new Error('The hosted Chip sandbox could not be verified.');
  }else if (url.protocol !== 'https:' || url.username || url.password || url.origin !== runtime.app.origin || url.origin === parentOrigin || platformHost(url.hostname)) throw new Error('The reviewed Chip must run on its own secure app origin.');
  if (!/^[a-f0-9]{64}$/i.test(runtime.runtime_id || '')) throw new Error('The reviewed Chip runtime could not be verified.');
  if (String(runtime.app.protocol_version) !== '1' || !Array.isArray(runtime.app.permissions) || runtime.app.permissions.some(permission => permission !== 'storage')) throw new Error('This Chip runtime uses unsupported permissions.');
  const services=runtime.app.services??[];
  if(!Array.isArray(services)||services.length>1||services.some(service=>service!=='social-scheduler')||(services.length&&!managed))throw new Error('This Chip runtime uses unsupported services.');
  if (!ownObject(runtime.context) || typeof runtime.context.merchant_id!=='string' || !runtime.context.merchant_id || typeof runtime.context.chip_id!=='string' || !runtime.context.chip_id) throw new Error('The Chip workspace context is unavailable.');
  return {...runtime, app:{...app,url:url.href,origin:managed?'null':url.origin,services:[...services]}, context:publicChipContext(runtime.context)};
}

export function publicChipContext(context) {
  return Object.fromEntries(['merchant_id','merchant_name','chip_id','chip_name'].filter(key => typeof context?.[key] === 'string').map(key => [key,context[key]]));
}

export function checkedChipStorage(data) {
  if (!ownObject(data)) throw new Error('Chip storage must be a JSON object.');
  const inspect = (value, depth) => {
    if (depth > 32) throw new Error('Chip storage is nested too deeply.');
    if (value === null || ['string','boolean'].includes(typeof value)) return;
    if (typeof value === 'number' && Number.isFinite(value)) return;
    if (!Array.isArray(value) && !ownObject(value)) throw new Error('Chip storage must contain JSON values only.');
    for (const [key,item] of Object.entries(value)) {
      if (['__proto__','prototype','constructor'].includes(key)) throw new Error('Chip storage contains a reserved key.');
      inspect(item,depth+1);
    }
  };
  inspect(data,0);
  const json = JSON.stringify(data);
  if (new TextEncoder().encode(json).byteLength > CHIP_STORAGE_MAX_BYTES) throw new Error('Chip storage is limited to 64 KB.');
  return JSON.parse(json);
}

export function checkedChipServiceRequest(service,operation,data={}) {
  if(service!=='social-scheduler'||!socialOperations.includes(operation))throw new Error('This Chip service operation is not supported.');
  const checked=checkedChipStorage(data);
  if(new TextEncoder().encode(JSON.stringify(checked)).byteLength>CHIP_SERVICE_MAX_BYTES)throw new Error('Chip service requests are limited to 32 KB.');
  return {service,operation,data:checked};
}

export function createChipAppBridge({origin,app,session,getFrameWindow,context,getStorage,setStorage,requestService,onAccessDenied=()=>{},onConnected=()=>{}}) {
  const opaque=app?.type==='platform';
  if(opaque){
    normalizeChipApp(app);
    if(origin!=='null'||typeof session!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session))throw new Error('A verified platform app and frame session are required.');
  }else if(origin==='null'||origin==='*')throw new Error('Opaque replies require a verified platform app.');
  let disposed=false,windowStart=Date.now(),requestCount=0;
  const pending=new Set();
  const receive=async event=>{
    const source=getFrameWindow();
    if (disposed || !source || event.source !== source || event.origin !== origin) return;
    const message=event.data;
    if(opaque&&message?.session!==session)return;
    if (!ownObject(message) || message.namespace!==CHIP_APP_NAMESPACE || message.version!==CHIP_APP_VERSION || message.type!=='request' || typeof message.id!=='string' || !/^[A-Za-z0-9_-]{1,100}$/.test(message.id)) return;
    const reply=body=>{if(!disposed&&source===getFrameWindow())source.postMessage({namespace:CHIP_APP_NAMESPACE,version:CHIP_APP_VERSION,type:'response',id:message.id,...(opaque?{session}:{}),...body},opaque?'*':origin);};
    if (pending.has(message.id)) return;
    if (Date.now()-windowStart>=60000){windowStart=Date.now();requestCount=0;}
    if (++requestCount>120 || pending.size>=8){reply({ok:false,error:'Too many Chip requests. Please wait and retry.'});return;}
    pending.add(message.id);
    try {
      let data;
      if (message.method==='context') data=publicChipContext(await context());
      else if (message.method==='getStorage') {const result=await getStorage();data={data:checkedChipStorage(result.data),revision:result.revision};}
      else if (message.method==='setStorage') {
        if (message.revision!==undefined && (!Number.isSafeInteger(message.revision)||message.revision<0)) throw new Error('Invalid storage revision.');
        const result=await setStorage({data:checkedChipStorage(message.data),...(message.revision!==undefined?{revision:message.revision}:{})});
        data={data:checkedChipStorage(result.data),revision:result.revision};
      } else if(message.method==='requestService') {
        if(!opaque||!Array.isArray(app.services)||!app.services.includes(message.service)||typeof requestService!=='function')throw new Error('This Chip service is not enabled for this reviewed app.');
        const serviceRequest=checkedChipServiceRequest(message.service,message.operation,message.data);
        data=await requestService(serviceRequest);
      } else throw new Error('This Chip method is not supported.');
      reply({ok:true,data});
      if(!disposed)onConnected();
    } catch(error) {
      const denied=[401,403,404].includes(error?.status);
      const serviceValidation=message.method==='requestService'&&[400,413].includes(error?.status)&&typeof error.message==='string'&&error.message.length<=300;
      reply({ok:false,error:denied?'Chip access is no longer available.':serviceValidation?error.message:error?.status===409?'The app or saved data changed. Reload before saving again.':error?.status?'Unable to complete this Chip request.':error.message||'Unable to complete this Chip request.'});
      if(denied)onAccessDenied();
    } finally {pending.delete(message.id);}
  };
  return {receive,dispose(){disposed=true;pending.clear();}};
}
