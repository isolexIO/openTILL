import {merchantOwner} from '../shared/chip-policy.js';
import {merchantCurrency} from '../shared/currency.js';
import {get,parse,transaction,audit,fail} from './workflow-store.js';
import {merchantPickReports,validDate} from './doordash-reporting.js';

// A location's private work in progress cannot grant API access, enroll a
// merchant, change the source catalog, dispatch deliveries or activate a Chip.
const check=(ok,msg='Invalid store setup.')=>{if(!ok)throw fail(400,msg);};
const shape=(v,keys)=>check(v && typeof v==='object' && !Array.isArray(v) &&
  Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k)));
const validId=id=>typeof id==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
const time=t=>typeof t==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
const str=(v,n=150)=>typeof v==='string'?v.trim().slice(0,n):'';
const number=v=>typeof v==='number'||(typeof v==='string'&&/^\d+(\.\d+)?$/.test(v))?Number(v):NaN;
export function scopedCatalog(rows,mid,location) {
  const source=rows.filter(p=>p.merchant_id===mid && p.is_active===true &&
    (location?.catalog_mode==='standalone'?p.location_id===location.id:(!p.location_id||p.location_id===location?.id)));
  const codes=new Map();
  for(const p of source){
    const k=str(p.sku).toUpperCase();
    codes.set(k,(codes.get(k)||0)+1);
  }
  return source.map(p=>{
    const issues=[],sku=str(p.sku),name=str(p.name),price=number(p.price),qty=number(p.stock_quantity);
    if(!name)issues.push('Missing name');
    if(!sku)issues.push('Missing SKU');
    else if(codes.get(sku.toUpperCase())>1)issues.push('Duplicate SKU');
    if(!Number.isFinite(price)||price<=0||price>999999.99||Math.abs(price*100-Math.round(price*100))>1e-5)issues.push('Check price');
    if(!Number.isSafeInteger(qty)||qty<0)issues.push('Check stock');
    if(p.is_open_item||p.age_restricted||p.pricing_type==='weight'||p.pizza_config?.enabled||p.modifiers?.length)issues.push('Requires manual review');
    const available=!issues.length && p.is_available!==false && qty>0;
    return {id:p.id,sku,name,price:Number.isFinite(price)?price:null,quantity:Number.isFinite(qty)?qty:null,
      description:str(p.description,500),hasImage:!!str(p.image_url),issues,available};
  });
}
export function emptyDraft(){
  return {zone:'',week:Array(7).fill(null),closures:[],offers:[],prepMinutes:20,reserve:0,
    driveInterest:false,reports:[]};
}
export function validateSetup(d,items) {
  shape(d,Object.keys(emptyDraft()));
  check(typeof d.zone==='string'&&d.zone.length<=80&&/^(?:UTC|[A-Za-z_]+\/[\w+/-]+)$/.test(d.zone),'Choose a time zone.');
  try{new Intl.DateTimeFormat('en',{timeZone:d.zone});}catch{throw fail(400,'Choose a valid time zone.');}
  check(Array.isArray(d.week)&&d.week.length===7,'Include all seven weekdays.');
  for(const slot of d.week)if(slot!==null){
    shape(slot,['open','close']);
    check(time(slot.open)&&time(slot.close)&&slot.open<slot.close,'Use a same-day closing time after opening.');
  }
  check(Array.isArray(d.closures)&&d.closures.length<=100&&d.closures.every(validDate)&&
    new Set(d.closures).size===d.closures.length,'Choose up to 100 distinct closure dates.');
  check(Number.isInteger(d.reserve)&&d.reserve>=0&&d.reserve<=9999,'Reserve must be 0 to 9999 units.');
  check(Number.isInteger(d.prepMinutes)&&d.prepMinutes>=1&&d.prepMinutes<=240,'Preparation must take 1 to 240 minutes.');
  check(typeof d.driveInterest==='boolean');
  check(Array.isArray(d.reports)&&d.reports.length<=Object.keys(merchantPickReports).length &&
    d.reports.every(r=>typeof r==='string'&&Object.hasOwn(merchantPickReports,r))&&new Set(d.reports).size===d.reports.length,'Choose available report types.');
  check(Array.isArray(d.offers)&&d.offers.length<=50,'Save up to 50 offers.');
  const eligible=new Set(items.filter(p=>!p.issues.length).map(p=>p.id));
  const seen=[];
  for(const o of d.offers){
    shape(o,['item','percent','start','end']);
    check(validId(o.item)&&eligible.has(o.item),'Choose a product with no catalog issues at this location.');
    check(Number.isInteger(o.percent)&&o.percent>=1&&o.percent<100,'Use a whole discount from 1 to 99%.');
    check(validDate(o.start)&&validDate(o.end)&&o.start<=o.end,'Check the offer dates.');
    check(!seen.some(v=>v.item===o.item&&o.start<=v.end&&o.end>=v.start),'Offer dates for the same product overlap.');
    seen.push(o);
  }
  return d;
}
const ddl='CREATE TABLE IF NOT EXISTS merchant_delivery_drafts ('+
  'merchant_id VARBINARY(100) NOT NULL, store_key VARBINARY(110) NOT NULL, revision INT UNSIGNED NOT NULL, draft JSON NOT NULL, '+
  'updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, PRIMARY KEY (merchant_id,store_key)) ENGINE=InnoDB';
let ready;
export async function loadDeliverySetup(pool,req,write=false) {
  const mid=merchantOwner(req);
  if(!validId(mid)||req.user.status!=='active'||req.merchantContext||req.user.original_admin_id)throw fail(403,'Sign in as the live merchant owner.');
  const params=write?req.body:req.query;
  if(write)shape(params,['location','version','draft']);
  else check(params && Object.keys(params).every(k=>k==='location'));
  const requested=params.location;
  check(requested===undefined||requested===''||validId(requested),'Invalid location.');
  if(write)check(typeof requested==='string'&&Number.isSafeInteger(params.version)&&params.version>=0);
  // DDL precedes the transaction because MySQL implicitly commits on DDL.
  ready??=pool.query(ddl).catch(err=>{ready=null;throw err;});
  await ready;
  return transaction(pool,async db=>{
    const merchant=await get(db,'Merchant',mid,write);
    if(!merchant||merchant.id!==mid||merchant.is_demo||merchant.status!=='active')throw fail(403,'An active live merchant is required.');
    async function records(entity,limit){
      const [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? ORDER BY id LIMIT ?",[entity,mid,limit+1]);
      if(rows.length>limit)throw fail(409,'This store exceeds the setup preview limit. Contact support.');
      return rows.map(r=>({...parse(r.record_json),id:r.id})).filter(p=>p.merchant_id===mid);
    }
    const locations=await records('Location',200);
    const active=locations.filter(x=>x.is_active!==false&&validId(x.id));
    const defaults=active.find(x=>x.is_default===true)||active[0];
    const chosen=requested===undefined?(defaults?.id||''):requested;
    const loc=active.find(x=>x.id===chosen);
    if(!loc && (chosen!==''||locations.length))throw fail(404,'Select an active location belonging to this store.');
    const stores=active.map(l=>({id:l.id,name:str(l.name)||'Store'}));
    if(!stores.length)stores.push({id:'',name:str(merchant.business_name)||'Main store'});
    const items=scopedCatalog(await records('Product',5000),mid,loc);
    const key=chosen?'store:'+chosen:'main';
    const [rows]=await db.query('SELECT revision,draft FROM merchant_delivery_drafts WHERE merchant_id=? AND store_key=?'+(write?' FOR UPDATE':''),[mid,key]);
    const row=rows[0];
    let version=row?.revision??0,draft=row?parse(row.draft):emptyDraft();
    if(write){
      if(params.version!==version)throw fail(409,'This draft changed in another session. Reload before saving.');
      draft=validateSetup(params.draft,items);
      version++;
      if(row)await db.query('UPDATE merchant_delivery_drafts SET draft=?,revision=? WHERE merchant_id=? AND store_key=?',[JSON.stringify(draft),version,mid,key]);
      else await db.query('INSERT INTO merchant_delivery_drafts (draft,revision,merchant_id,store_key) VALUES (?,?,?,?)',[JSON.stringify(draft),version,mid,key]);
      await audit(db,req,'merchant.delivery_draft.saved','Merchant',mid,{location:chosen,version});
    }
    return {merchant:mid,location:chosen,stores,items,currency:merchantCurrency(merchant),version,draft,reportTypes:merchantPickReports,
      pickupDetails:!!(str(loc?.address||merchant.address)&&str(loc?.phone||merchant.phone)),connected:false};
  });
}
