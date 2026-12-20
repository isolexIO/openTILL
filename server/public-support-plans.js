import {Router} from 'express';
import pool from './db.js';
import {cardProfile,cardStatus} from './site-card.js';
import {getDUCMarketPrice,usdToDUCRaw} from './duc-market-price.js';
export function publicSupportPlans(records,market){
 return records.filter(p=>p.is_active===true&&p.plan_id&&p.name&&Number.isFinite(Number(p.price_monthly))&&Number(p.price_monthly)>=0).sort((a,b)=>(Number(a.sort_order)||0)-(Number(b.sort_order)||0)||String(a.name).localeCompare(String(b.name))).map(p=>{
  let duc=null;try{const raw=Number(p.price_monthly)===0?0n:usdToDUCRaw(String(p.price_monthly),6,market);duc=(raw/1000000n).toString()+'.'+(raw%1000000n).toString().padStart(6,'0');}catch{}
  return {plan_id:String(p.plan_id).slice(0,100),name:String(p.name).slice(0,160),description:String(p.description||p.tagline||'').slice(0,2000),price_monthly:Number(p.price_monthly),duc_estimate:duc,is_featured:p.is_featured===true,features:(Array.isArray(p.features)?p.features:[]).slice(0,50).filter(f=>f&&typeof f.text==='string'&&f.text.trim()).map(f=>({text:f.text.slice(0,500),included:f.included===true}))};
 });
}
const router=Router();
router.get('/api/public/support-plans',async(_req,res,next)=>{try{
 const [rows]=await pool.query("SELECT record_json FROM entity_records WHERE entity_name='SubscriptionPlan' ORDER BY created_at DESC LIMIT 1000");
 const [market,stripe_available]=await Promise.all([
   getDUCMarketPrice().catch(()=>null),
   cardProfile().then(p=>cardStatus(p).available,()=>false)
 ]);
 const plans=rows.map(r=>{try{return typeof r.record_json==='string'?JSON.parse(r.record_json):r.record_json;}catch{return null;}}).filter(Boolean);
 res.set('Cache-Control','no-store').json({plans:publicSupportPlans(plans,market),market,stripe_available,payment_token:'DUC',pricing_currency:'USD',rate_source:market?.source||null,generated_at:new Date().toISOString()});
}catch(e){next(e);}});
export default router;
