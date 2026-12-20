import {catalogDevices,readerCatalogName} from '../shared/device-shop.js';
import {TERMINAL_MSPS} from '../shared/terminal-catalog.js';
import {publicChip,isPublishedChip,catalogMarket} from './public-chip-projection.js';
import {publicCatalogBuilders} from './public-builder-profile.js';
import {getOnlineMenuCatalog} from './online-menu-catalog.js';
import {catalogDelivery,delivery} from './flock-routes.js';
import {Router} from 'express';import pool from './db.js';import {route,fail,throttle,parse} from './workflow-store.js';
import {commerceChipId} from '../shared/chip-policy.js';
import {getCardGateways} from './card-gateways.js';
import {publicPaymentGateways} from './public-payment-gateways.js';

export async function commerceChipOpen(chips, db = pool) {
  if (!chips.some(c=>c.id===commerceChipId)) return false;
  const settings=await getCardGateways(db);
  return publicPaymentGateways({},process.env,Date.now(),settings).gateways.moonpay_commerce.status==='available';
}
const router=Router();
delivery.mount(router,pool);
router.get('/api/public/online-menu/:merchantId',throttle(120),(req,res,next)=>{res.set('Cache-Control','no-store');next();},route(async req=>getOnlineMenuCatalog(req,{deliver:catalogDelivery(req,req.res)})));
export {publicChip,isPublishedChip,catalogMarket} from './public-chip-projection.js';
export {publicDevice} from '../shared/terminal-catalog.js';
async function records(entity){const[rows]=await pool.query('SELECT id,record_json FROM entity_records WHERE entity_name=? ORDER BY created_at DESC',[entity]);return rows.map(r=>({...parse(r.record_json),id:r.id}));}
router.get('/api/public/catalog/devices',throttle(120),route(async()=>({success:true,items:catalogDevices(await records('AffiliateProduct'))})));
router.get('/api/public/catalog/readers-:processor',throttle(120),route(async req=>{
 const processor=Object.keys(TERMINAL_MSPS).find(id=>readerCatalogName(id)==='readers-'+req.params.processor);
 if(!processor)throw fail(404,'Unknown processor');
 return {success:true,items:catalogDevices(await records('AffiliateProduct'),processor)};
}));
router.get('/api/public/catalog/chips',throttle(120),route(async()=>{const market=await catalogMarket();const chips=(await records('Chip')).filter(isPublishedChip);const builders=await publicCatalogBuilders(pool,chips);const commerceAvailable=await commerceChipOpen(chips);return {success:true,market,items:chips.map(r=>publicChip(r,market,builders.get(r.builder_id),{commerceAvailable,builderEligible:builders.has(r.builder_id)}))};}));
router.get('/api/public/catalog/chips/:id',throttle(120),route(async req=>{const r=(await records('Chip')).find(r=>r.id===req.params.id&&isPublishedChip(r));if(!r)throw fail(404,'Chip not found');const market=await catalogMarket();const builders=await publicCatalogBuilders(pool,[r]);const commerceAvailable=await commerceChipOpen([r]);return {success:true,market,item:publicChip(r,market,builders.get(r.builder_id),{commerceAvailable,builderEligible:builders.has(r.builder_id)})};}));export default router;
