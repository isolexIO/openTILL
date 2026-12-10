import {Router} from 'express';import crypto from 'node:crypto';import pool from './db.js';import {requireAuth} from './auth.js';
import {scope,get,put,audit,route,throttle,transaction,fail,text,parse} from './workflow-store.js';
import {validatePizzaConfig,quotePizza} from '../shared/pizza.js';
import {controllerTargets,exampleGrades,validateForecourtConfiguration,freshPumps,simulatePump} from '../shared/forecourt.js';
const router=Router();
export function verticalScope(req,id){if(req.merchantPreview&&String(req.merchantContext?.merchant_id)!==id)throw fail(403,'Merchant mismatch');scope(req,'merchant',id);}
function id(req){const v=text(req.body?.merchant_id,100);if(!/^[a-zA-Z0-9_-]{1,100}$/.test(v))throw fail(400,'Merchant ID required');verticalScope(req,v);return v;}
function noPreview(req){if(req.merchantPreview||req.demoSession)throw fail(403,'Exit merchant preview before changing industry configuration');}
export async function initializeVerticals(){
 await pool.query(`CREATE TABLE IF NOT EXISTS forecourt_sites (merchant_id VARCHAR(100) PRIMARY KEY,state_json JSON NOT NULL,version INT NOT NULL DEFAULT 1,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 await pool.query(`CREATE TABLE IF NOT EXISTS forecourt_simulator_commands (merchant_id VARCHAR(100) NOT NULL,request_key VARCHAR(100) NOT NULL,payload_hash CHAR(64) NOT NULL,result_json JSON NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(merchant_id,request_key)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
router.post('/api/functions/savePizzaConfiguration',requireAuth,throttle(30),route(req=>transaction(pool,async db=>{
 noPreview(req);const merchantId=id(req),p=await get(db,'Product',text(req.body.product_id,100),true);if(!p||p.merchant_id!==merchantId)throw fail(404,'Product not found');
 if(p.is_open_item||p.pricing_type==='weight')throw fail(409,'Pizza builder needs a standard fixed-price product');
 const oldVersion=Number(p.pizza_config?.version||0);if(req.body.version!==oldVersion)throw fail(409,'Pizza configuration changed. Reload before saving');
 const config=validatePizzaConfig(req.body.config);config.version=oldVersion+1;p.pizza_config=config;
 const product=await put(db,'Product',p,true);await audit(db,req,'pizza.configuration.updated','Product',p.id,{merchant_id:merchantId,version:config.version,enabled:config.enabled});return {success:true,product};
})));
router.post('/api/functions/quotePizza',requireAuth,throttle(120),route(async req=>{
 const merchantId=id(req),p=await get(pool,'Product',text(req.body.product_id,100));if(!p||p.merchant_id!==merchantId||p.is_active===false)throw fail(404,'Pizza product unavailable');return {success:true,product_id:p.id,product_name:p.name,...quotePizza(p,req.body.selection)};
}));
router.post('/api/functions/getForecourtStatus',requireAuth,throttle(120),route(async req=>{
 const merchantId=id(req);const [[row]]=await pool.query('SELECT state_json,version FROM forecourt_sites WHERE merchant_id=?',[merchantId]);
 return {success:true,controller_targets:controllerTargets,live_control_available:false,vendor_activation:'Vendor-approved interface specifications, licensing, site access and certification are required. No physical pump adapter is active.',site:row?{...parse(row.state_json),version:row.version}:{vendor:'verifone_commander',mode:'disabled',pump_count:4,grades:exampleGrades,pumps:[],sales:[],version:0}};
}));
router.post('/api/functions/saveForecourtConfiguration',requireAuth,throttle(15),route(req=>transaction(pool,async db=>{
 noPreview(req);const merchantId=id(req),m=await get(db,'Merchant',merchantId);if(!m)throw fail(404,'Merchant not found');
 const c=validateForecourtConfiguration(req.body.config),[[row]]=await db.query('SELECT state_json,version FROM forecourt_sites WHERE merchant_id=? FOR UPDATE',[merchantId]);
 if(req.body.version!==Number(row?.version||0))throw fail(409,'Forecourt changed. Reload before saving');const old=row?parse(row.state_json):null;
 if(old?.pumps.some(p=>['authorized','dispensing'].includes(p.state)))throw fail(409,'Finish active simulations before changing configuration');
 const state={...c,pumps:freshPumps(c.pump_count),sales:old?.sales||[]};
 await db.query('INSERT INTO forecourt_sites (merchant_id,state_json) VALUES (?,?) ON DUPLICATE KEY UPDATE state_json=VALUES(state_json),version=version+1',[merchantId,JSON.stringify(state)]);
 await audit(db,req,'forecourt.simulator.configured','Merchant',merchantId,{vendor:c.vendor,mode:c.mode,pumps:c.pump_count,physical_commands:false});return {success:true};
})));
router.post('/api/functions/simulateForecourtCommand',requireAuth,throttle(120),route(req=>transaction(pool,async db=>{
 noPreview(req);const merchantId=id(req),key=text(req.body.request_key,100);if(!/^[a-zA-Z0-9_-]{8,100}$/.test(key))throw fail(400,'A unique request key is required');
 const cmd={pump_number:req.body.pump_number,operation:req.body.operation,grade_id:req.body.grade_id??null,preset_cents:req.body.preset_cents??null,volume_milligallons:req.body.volume_milligallons??null};
 const hash=crypto.createHash('sha256').update(JSON.stringify(cmd)).digest('hex');
 const [[row]]=await db.query('SELECT state_json,version FROM forecourt_sites WHERE merchant_id=? FOR UPDATE',[merchantId]);if(!row)throw fail(409,'Configure the forecourt simulator first');
 const [[cached]]=await db.query('SELECT payload_hash,result_json FROM forecourt_simulator_commands WHERE merchant_id=? AND request_key=?',[merchantId,key]);if(cached){if(cached.payload_hash!==hash)throw fail(409,'Request key already used for different simulator instructions');return parse(cached.result_json);}
 const site=parse(row.state_json);if(site.mode!=='simulator')throw fail(409,'Only simulator commands are enabled; physical pump control is unavailable');
 if(req.body.version!==row.version)throw fail(409,'Pump state changed. Refresh before sending another simulation command');
 const i=site.pumps.findIndex(p=>p.number===cmd.pump_number);if(i<0)throw fail(404,'Pump not found');
 const {pump,sale}=simulatePump(site.pumps[i],cmd,site.grades,crypto.randomUUID());site.pumps[i]=pump;if(sale)site.sales=[{...sale,completed_at:new Date().toISOString()},...site.sales].slice(0,100);
 const result={success:true,simulation:true,physical_commands:false,pump,version:row.version+1};
 await db.query('UPDATE forecourt_sites SET state_json=?,version=version+1 WHERE merchant_id=?',[JSON.stringify(site),merchantId]);
 await db.query('INSERT INTO forecourt_simulator_commands (merchant_id,request_key,payload_hash,result_json) VALUES (?,?,?,?)',[merchantId,key,hash,JSON.stringify(result)]);
 await audit(db,req,'forecourt.simulator.'+cmd.operation,'Merchant',merchantId,{pump_number:cmd.pump_number,request_key:key,simulation:true});return result;
})));
export default router;

// Re-price every pizza item before the existing Order authorization/payment
// handlers. The browser cannot bypass pricing by removing its pizza marker.
export function pizzaOrderValidation(db=pool){return async(req,res,next)=>{
 if(!['POST','PATCH'].includes(req.method)||!/^\/api\/entities\/(Order|OnlineOrder)(?:\/[^/]+)?$/.test(req.path)||!Array.isArray(req.body?.items))return next();
 try{
  if(!req.user)throw fail(401,'Sign-in required');let merchantId=text(req.body.merchant_id,100);
  if(!merchantId){const parts=req.path.split('/');if(parts.length===5){const old=await get(db,parts[3],parts[4]);merchantId=old?.merchant_id||'';}}
  verticalScope(req,merchantId);if(req.body.items.length>250)throw fail(400,'Too many order items');
  const ids=[...new Set(req.body.items.map(i=>i?.product_id).filter(v=>typeof v==='string'&&v.length<=100))];if(!ids.length)return next();
  const [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Product' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? AND id IN ("+ids.map(()=>'?').join(',')+')',[merchantId,...ids]);
  const products=new Map(rows.map(r=>[r.id,{...parse(r.record_json),id:r.id}]));
  for(const item of req.body.items){const p=products.get(item.product_id),mods=Array.isArray(item.modifiers)?item.modifiers:[],markers=mods.filter(m=>m?.type==='pizza');
   if(!p?.pizza_config?.enabled){if(markers.length)throw fail(409,'Pizza product is unavailable for this merchant');continue;}
   if(p.is_active===false||markers.length!==1||mods.length!==1)throw fail(409,'A fresh pizza configuration is required');
   const q=quotePizza(p,markers[0].selection),quantity=Number(item.quantity);
   if(!Number.isInteger(quantity)||quantity<1||quantity>1000||markers[0].configuration_version!==p.pizza_config.version||Number(item.unit_price)!==q.base_price||Math.round(Number(item.item_total)*100)!==q.total_cents*quantity)throw fail(409,'Pizza price changed or does not match the catalog. Rebuild this item.');
   item.modifiers=[q.modifier];item.product_name=p.name;item.unit_price=q.base_price;item.item_total=q.total_cents*quantity/100;
  }
  next();
 }catch(e){next(e);}
};}
