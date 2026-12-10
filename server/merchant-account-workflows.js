import {Router} from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import pool from './db.js';
import {requireAuth,requireAdmin} from './auth.js';
import {inviteWallet} from './wallet-invitations.js';
import {get,list,put,transaction,audit,parse,text,fields,fail,route,throttle} from './workflow-store.js';
const router=Router();
router.post('/api/functions/activateMerchant',requireAuth,requireAdmin,route(async req=>transaction(pool,async db=>{
  const b=req.body||{},merchant=await get(db,'Merchant',text(b.merchant_id,100),true);if(!merchant)throw fail(404,'Merchant not found');
  if(!['activate','reject'].includes(b.action))throw fail(400,'Choose activate or reject');
  const status=b.action==='reject'?'rejected':'pending';
  const updated=await put(db,'Merchant',{...merchant,status,onboarding_approved:b.action==='activate'},true);
  await audit(db,req,'merchant.'+b.action,'Merchant',merchant.id);return {success:true,merchant:updated,wallet_activation_required:b.action==='activate'};
})));
router.post('/api/functions/createMerchantAccount',requireAuth,requireAdmin,throttle(10),route(async req=>{
  const b=req.body||{};
  const result=await transaction(pool,async db=>{
    let merchant=b.merchant_id?await get(db,'Merchant',text(b.merchant_id,100),true):null;
    if(b.merchant_id&&!merchant)throw fail(404,'Merchant not found');
    if(!merchant){
      const data=fields(b,['business_name','display_name','owner_name','owner_email','phone','address','tax_id']);
      if(!text(data.business_name,200)||!text(data.owner_name,160)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(data.owner_email,254)))throw fail(400,'Business name, owner name, and valid owner email required');
      merchant=await put(db,'Merchant',{...data,owner_email:data.owner_email.trim().toLowerCase(),status:'pending',onboarding_approved:true,settings:{}});
    }
    const email=text(merchant.owner_email,254).toLowerCase();if(!email)throw fail(409,'Add an owner email before creating wallet access');
    const [users]=await db.query('SELECT id,name,email,role,status,profile FROM users WHERE email=? FOR UPDATE',[email]);let user=users[0];
    if(user){const profile=parse(user.profile);if(String(profile.merchant_id||'')!==merchant.id||!['merchant_owner','merchant_admin'].includes(user.role))throw fail(409,'Owner email already belongs to another account. Use the account assignment tools.');}
    else{
      user={id:crypto.randomUUID(),name:merchant.owner_name||merchant.business_name,email,role:'merchant_owner',status:'pending'};
      const hash=await bcrypt.hash(crypto.randomBytes(48).toString('base64'),12);
      await db.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)',[user.id,user.name,email,hash,user.role,user.status,JSON.stringify({merchant_id:merchant.id,...(merchant.dealer_id?{dealer_id:merchant.dealer_id}:{})})]);
    }
    await audit(db,req,'merchant.owner.provisioned','Merchant',merchant.id,{owner_user_id:user.id});return {merchant,user};
  });
  const [wallets]=await pool.query('SELECT wallet_address FROM user_wallets WHERE user_id=?',[result.user.id]);
  let invited=false;if(!wallets.length){await inviteWallet(result.user);invited=true;}
  return {success:true,merchant:result.merchant,user_id:result.user.id,wallet_invitation_sent:invited,already_activated:Boolean(wallets.length)};
}));
router.post('/api/functions/deleteMerchant',requireAuth,requireAdmin,route(async req=>transaction(pool,async db=>{
  const merchant=await get(db,'Merchant',text(req.body?.merchantId||req.body?.merchant_id,100),true);if(!merchant)throw fail(404,'Merchant not found');
  await put(db,'Merchant',{...merchant,status:'deleted',deleted_at:new Date().toISOString(),deleted_by:req.user.id},true);
  await db.query("UPDATE users SET status='suspended' WHERE JSON_UNQUOTE(JSON_EXTRACT(profile,'$.merchant_id'))=?",[merchant.id]);
  await audit(db,req,'merchant.archived','Merchant',merchant.id);return {success:true,archived:true};
})));
router.post('/api/functions/clearDemoMenu',requireAuth,requireAdmin,route(async req=>transaction(pool,async db=>{
  const b=req.body||{},email=text(b.email,254).toLowerCase(),matches=(await list(db,'Merchant')).filter(m=>b.merchant_id?m.id===b.merchant_id:[m.owner_email,m.email,m.contact_email].some(e=>String(e||'').toLowerCase()===email));
  if(matches.length!==1)throw fail(matches.length?409:404,'Provide a unique merchant email or merchant_id');
  const merchant=await get(db,'Merchant',matches[0].id,true),stats={products:0,departments:0};
  for(const entity of ['Product','Department'])for(const record of (await list(db,entity)).filter(r=>r.merchant_id===merchant.id&&r.is_demo===true&&r.id.startsWith('demo_'))){
    await db.query('DELETE FROM entity_records WHERE entity_name=? AND id=?',[entity,record.id]);stats[entity==='Product'?'products':'departments']++;
  }
  await audit(db,req,'demo_menu.cleared','Merchant',merchant.id,{stats});return {success:true,merchant_id:merchant.id,stats,message:'Generated demo catalog removed. Other business data was preserved.'};
})));
export default router;
