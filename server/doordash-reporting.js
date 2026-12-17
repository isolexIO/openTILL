import crypto from 'node:crypto';
import {fail} from './workflow-store.js';

export const merchantPickReports = {
  ORDER_DETAIL:'Order details', CANCELLED_ORDERS:'Canceled orders',
  PAYOUT_SUMMARY:'Payout summary', TRANSACTION_DETAIL:'Transactions',
  MENU_ITEM_ERROR:'Item errors', MENU_OPEN_HOURS:'Regular hours', MENU_SPECIAL_HOURS:'Special hours'
};
export function validDate(value) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value)) return false;
  const time = Date.parse(value+'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value;
}
const uuid = value => typeof value==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const unavailable=()=>fail(503,'DoorDash Reporting needs a verified store and approved Reporting access.');
const base='https://openapi.doordash.com/dataexchange/v1/reports';

// Internal worker adapter only. Never use a merchant draft, submitted store ID or
// Marketplace/Drive credential as authority. No public endpoint accepts report IDs.
export function reportingClient({resolveGrant,transport=fetch,now=Date.now}) {
  async function grant(owner,location) {
    if (!owner || !location || typeof resolveGrant !== 'function') throw unavailable();
    const g=await resolveGrant(owner,location);
    if (!g || g.merchantId!==owner || g.location!==location || g.product!=='reporting' ||
        g.approved!==true || g.storeAuthorized!==true || !Number.isSafeInteger(g.storeId) || g.storeId<1 ||
        !uuid(g.developer_id) || !uuid(g.key_id) || !/^[\w+/-]{32,126}={0,2}$/.test(g.signing_secret||'')) throw unavailable();
    return g;
  }
  async function call(g,suffix,body) {
    const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
    const iat=Math.floor(now()/1000);
    const input=encode({alg:'HS256',typ:'JWT','dd-ver':'DD-JWT-V1'})+'.'+
      encode({aud:'doordash',iss:g.developer_id,kid:g.key_id,iat,exp:iat+300});
    const signature=crypto.createHmac('sha256',Buffer.from(g.signing_secret,'base64url')).update(input).digest('base64url');
    try {
      const r=await transport(base+suffix,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{Authorization:'Bearer '+input+'.'+signature,'Content-Type':'application/json','User-Agent':'OpenTILL/1.0'},
        ...(body?{body:JSON.stringify(body)}:{})});
      if (!r.ok) throw Error();
      return await r.json();
    } catch {throw fail(502,'DoorDash could not process the report request.');}
  }
  // request and poll belong to the same trusted job. The returned signed URL
  // is for server-side retrieval only, never part of the merchant setup response.
  async function request(owner,location,type,start,end) {
    const g=await grant(owner,location);
    if (!Object.hasOwn(merchantPickReports,type) || typeof type!=='string' || !validDate(start) || !validDate(end) ||
        start>end || Date.parse(end)-Date.parse(start)>30*86400000 || Date.parse(end)>now()) throw fail(400,'Choose a valid report period of up to 31 days.');
    const r=await call(g,'',{store_ids:[g.storeId],report_type:type,start_date:start,end_date:end});
    if (!uuid(r?.report_id)) throw fail(502,'Missing DoorDash report reference.');
    const id=r.report_id;
    return async function poll(){
      const fresh=await grant(owner,location);
      if(fresh.storeId!==g.storeId || fresh.developer_id!==g.developer_id)throw unavailable();
      const result=await call(fresh,'/'+id+'/reportlink');
      if(result?.report_id!==id || !['PENDING','FAILED','SUCCEEDED'].includes(result.report_status))throw fail(502,'Invalid DoorDash report response.');
      if(result.report_status!=='SUCCEEDED')return {status:result.report_status};
      if(typeof result.report_link!=='string'||!result.report_link.startsWith('https://'))throw fail(502,'Missing report link.');
      return {status:'SUCCEEDED',link:result.report_link};
    };
  }
  return {request};
}
