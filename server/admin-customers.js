import { identityKey } from './signup-bonus-core.js';
import { Router } from 'express';
import { requireAuth, requireAdmin } from './auth.js';
import { publicCommunityCounts } from './public-community-counts.js';
const parse = value => typeof value === 'string' ? JSON.parse(value) : (value || {});
export function createAdminCustomersRouter({ pool, authenticate = requireAuth }) {
 const router = Router();
 router.get('/api/admin/customers', authenticate, requireAdmin, async (req,res,next) => {
  if (req.merchantPreview || req.merchantContext || req.user?.is_impersonating) return res.status(403).json({ error: 'Exit merchant preview to view all customers.' });
  res.set('Cache-Control','no-store');
  try {
   const [records] = await pool.query("SELECT entity_name,id,record_json,created_at FROM entity_records WHERE entity_name IN ('Customer','Merchant') ORDER BY created_at DESC,id DESC");
   const merchants = records.filter(r=>r.entity_name==='Merchant').map(r=>({...parse(r.record_json),id:r.id}));
   const names = new Map(merchants.map(m=>[String(m.id),m.business_name || m.name || m.id]));
   const customers = records.filter(r=>r.entity_name==='Customer').map(r=>({...parse(r.record_json),id:r.id,created_date:parse(r.record_json).created_date || r.created_at}));
   const publicCount = publicCommunityCounts({merchants,customers}).customerCount;
   const query = String(req.query.search || '').trim().toLowerCase().slice(0,200);
   const visible = customers.filter(c=>!query || [c.name,c.full_name,c.email,c.phone,c.merchant_id,names.get(String(c.merchant_id))].some(v=>String(v||'').toLowerCase().includes(query)));
   const limit = 50;
   const pages = Math.max(1,Math.ceil(visible.length/limit));
   const page = Math.min(pages,Math.max(1,parseInt(req.query.page,10)||1));
   const items = visible.slice((page-1)*limit,page*limit).map(c=>({
    id:c.id,name:c.name || c.full_name || '',email:c.email || '',phone:c.phone || '',merchant_id:c.merchant_id || '',
    merchant_name:names.get(String(c.merchant_id)) || c.merchant_name || '',status:c.status || 'Not specified',created_date:c.created_date,
    counted_on_homepage:publicCommunityCounts({merchants,customers:[c]}).customerCount===1
   }));
   res.json({customers:items,total:customers.length,filteredTotal:visible.length,publicCount,page,pages,updatedAt:new Date().toISOString()});
  } catch(error) { next(error); }
 });
 router.get('/api/admin/customers/:id', authenticate, requireAdmin, async (req,res,next) => {
  if (req.merchantPreview || req.merchantContext || req.user?.is_impersonating) return res.status(403).json({error:'Exit merchant preview to view customer accounts.'});
  res.set('Cache-Control','no-store');
  try {
   const id=String(req.params.id);
   if(!id || id.length>100) return res.status(400).json({error:'Invalid customer ID'});
   const [rows]=await pool.query("SELECT id,record_json,created_at FROM entity_records WHERE entity_name='Customer' AND id=?",[id]);
   if(!rows.length) return res.status(404).json({error:'Customer account not found'});
   const c={...parse(rows[0].record_json),id:rows[0].id};
   const number=key=>c[key]!==null && c[key]!==undefined && c[key]!=='' && Number.isFinite(Number(c[key])) ? Number(c[key]) : null;
   const customer={id:c.id,name:c.name||c.full_name||'',email:c.email||'',phone:c.phone||'',status:c.status||'Not specified',merchant_id:c.merchant_id||'',created_date:c.created_date||rows[0].created_at,
    referral_code:c.referral_code||'',loyalty_points:number('loyalty_points'),duc_balance:number('duc_balance'),duc_lifetime_earned:number('duc_lifetime_earned'),total_spent:number('total_spent'),visit_count:number('visit_count'),ref_clicks:number('ref_clicks'),ref_shares:number('ref_shares'),ref_conversions:number('ref_conversions'),ref_duc_earned:number('ref_duc_earned')};
   const [merchantRows]=await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Merchant'");
   const merchants=new Map(merchantRows.map(row=>{const m=parse(row.record_json);return [String(row.id),m.business_name||m.name||row.id];}));
   customer.merchant_name=merchants.get(String(c.merchant_id))||c.merchant_name||'';
   const [activityRows]=await pool.query("SELECT entity_name,id,record_json,created_at FROM entity_records WHERE entity_name IN ('CustomerMerchantLink','CustomerRedemption','DUCReward','Reward','Order','OnlineOrder') AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.customer_id'))=? ORDER BY created_at DESC,id DESC LIMIT 201",[id]);
   const activity=activityRows.slice(0,200).filter(row=>String(parse(row.record_json).customer_id)===id).map(row=>{
    const item=parse(row.record_json);
    const amount=key=>item[key]!==null && item[key]!==undefined && item[key]!=='' && Number.isFinite(Number(item[key])) ? Number(item[key]) : null;
    return {id:row.id,kind:row.entity_name,created_date:item.created_date||row.created_at,merchant_id:item.merchant_id||'',merchant_name:merchants.get(String(item.merchant_id))||item.merchant_name||'',status:item.status||'',reference:item.order_number||item.reward_name||item.name||row.id,points:amount('points')??amount('loyalty_points'),duc:amount('duc_amount')??amount('duc_earned')??amount('duc_redeemed'),amount:amount('total')??amount('amount'),currency:item.currency||'',link_type:item.link_type||''};
   });
   let subjectKey=null;try{subjectKey=identityKey(c.email);}catch{}
   const [signupAwards]=await pool.query("SELECT id,group_name,wallet_address,amount,status,signature,created_at FROM signup_bonus_awards WHERE subject_key=? OR (subject_type='customer' AND subject_id=?) ORDER BY created_at DESC LIMIT 10",[subjectKey,id]);
   for(const award of signupAwards)activity.unshift({id:award.id,kind:'SignupBonus',created_date:award.created_at,merchant_name:'openTILL',reference:award.group_name+' signup bonus',status:award.status,points:null,duc:Number(award.amount),amount:null,currency:'',signature:award.status==='paid'?award.signature:null});
   await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)',[req.user.id,'admin_customer_account_view','Customer',id,req.ip,JSON.stringify({view:'rewards_and_activity'})]);
   res.json({customer,activity,hasMore:activityRows.length>200,updatedAt:new Date().toISOString()});
  } catch(error) { next(error); }
 });
 return router;
}
