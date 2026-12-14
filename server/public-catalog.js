import {mergeTerminalCatalog,publicDevice} from '../shared/terminal-catalog.js';
import {publicChip,isPublishedChip,catalogMarket} from './public-chip-projection.js';
import {publicCatalogBuilders} from './public-builder-profile.js';
import {getOnlineMenuCatalog} from './online-menu-catalog.js';
import {hostedMenu} from './flock-routes.js';
import {Router} from 'express';import pool from './db.js';import {route,fail,throttle,parse} from './workflow-store.js';
const router=Router();
router.get('/api/public/online-menu/:merchantId',throttle(120),(req,res,next)=>{res.set('Cache-Control','no-store');next();},route(async req=>hostedMenu(req,await getOnlineMenuCatalog(req))));
export {publicChip,isPublishedChip,catalogMarket} from './public-chip-projection.js';
export {publicDevice} from '../shared/terminal-catalog.js';
async function records(entity){const[rows]=await pool.query('SELECT id,record_json FROM entity_records WHERE entity_name=? ORDER BY created_at DESC',[entity]);return rows.map(r=>({...parse(r.record_json),id:r.id}));}
router.get('/api/public/catalog/devices',throttle(120),route(async()=>({success:true,items:mergeTerminalCatalog(await records('AffiliateProduct')).map(publicDevice).sort((a,b)=>Number(b.sort_order||0)-Number(a.sort_order||0))})));
router.get('/api/public/catalog/chips',throttle(120),route(async()=>{const market=await catalogMarket();const chips=(await records('Chip')).filter(isPublishedChip);const builders=await publicCatalogBuilders(pool,chips);return {success:true,market,items:chips.map(r=>publicChip(r,market,builders.get(r.builder_id),{builderEligible:builders.has(r.builder_id)}))};}));
router.get('/api/public/catalog/chips/:id',throttle(120),route(async req=>{const r=(await records('Chip')).find(r=>r.id===req.params.id&&isPublishedChip(r));if(!r)throw fail(404,'Chip not found');const market=await catalogMarket();const builders=await publicCatalogBuilders(pool,[r]);return {success:true,market,item:publicChip(r,market,builders.get(r.builder_id),{builderEligible:builders.has(r.builder_id)})};}));export default router;
