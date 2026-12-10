import {signupReferrer,recordAttribution} from './signup-attribution.js';
import {safeOperationalError} from './security-logging.js';
import { sendWalletInvitation } from './wallet-invitations.js';
import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';
import pool from './db.js';

const router = Router();
const recent = new Map();
const sha256 = token => crypto.createHash('sha256').update(token).digest('hex');
const str = (value, max) => typeof value === 'string' ? value.trim().slice(0, max + 1) : '';
const emailOK = value => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const rateLimit = (req, res, next) => {
  const key = `${req.ip}:${str(req.body?.owner_email || '', 254).toLowerCase()}`;
  const now = Date.now();
  const hits = (recent.get(key) || []).filter(t => now - t < 3600000);
  if (hits.length >= 5) return res.status(429).json({success:false,error:'Too many registration attempts'});
  hits.push(now);recent.set(key,hits);
  if (recent.size > 10000) for (const [k,v] of recent) if (v.every(t => now-t >= 3600000)) recent.delete(k);
  next();
};
const sendVerification=sendWalletInvitation;
router.post('/api/public/merchants/register',rateLimit,async(req,res,next)=>{
  const body=req.body||{};
  const business=str(body.business_name,160);
  const owner=str(body.owner_name,160);
  const email=str(body.owner_email,254).toLowerCase();
  const referral=str(body.referral_code,100);
  const dealerId=str(body.dealer_id,100);
  const phone=str(body.phone,60), address=str(body.address,500);
  if (!business || business.length>160 || !owner || owner.length>160 || !emailOK(email) || phone.length>60 || address.length>500 || referral.length>100 || dealerId.length>100) return res.status(400).json({success:false,error:'Valid business, owner name, and email are required'});
  const merchantId=crypto.randomUUID(), userId=crypto.randomUUID(), tokenId=crypto.randomUUID();
  const token=crypto.randomBytes(32).toString('hex');
  const conn=await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [existing]=await conn.query('SELECT id FROM users WHERE email=? LIMIT 1',[email]);
    if(existing.length){await conn.rollback();return res.status(409).json({success:false,error:'An account with this email already exists'});}
    const ref=await signupReferrer(conn,{dealer_id:dealerId,referral_code:referral});
    const now=new Date().toISOString();
    const merchant={id:merchantId,business_name:business,display_name:business,owner_name:owner,owner_email:email,user_id:userId,phone,address,status:'pending',created_date:now,updated_date:now};
    if(ref?.type==='Ambassador'){merchant.ambassador_id=ref.id;merchant.dealer_id=ref.id;}
    await recordAttribution(conn,ref,userId,'merchant_owner',merchantId,business);
    // Do not trust browser-supplied Stripe verification, wallet ownership or financial entitlements.
    const profile={merchant_id:merchantId};
    const disabledPassword=await bcrypt.hash(crypto.randomBytes(48).toString('hex'),12);
    await conn.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)',[userId,owner,email,disabledPassword,'merchant_owner','pending',JSON.stringify(profile)]);
    await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)',['Merchant',merchantId,JSON.stringify(merchant)]);
    await conn.query('INSERT INTO account_activation_tokens (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)',[tokenId,userId,sha256(token),Date.now()+86400000]);
    await conn.commit();
  }catch(err){await conn.rollback().catch(()=>{});return next(err);}finally{conn.release();}
  try {
    const url=new URL('/Login',process.env.PUBLIC_APP_URL||'https://main.opentill.io');url.hash=new URLSearchParams({invite:token}).toString();
    await sendVerification(email,url.toString());
    return res.status(201).json({success:true,merchant:{id:merchantId,status:'pending'},message:'Check your email to activate your merchant account.'});
  }catch(err){console.error('Merchant verification email delivery failed:',safeOperationalError(err));return res.status(503).json({success:false,error:'Account created but verification email could not be sent. Contact support to resend activation.',merchant:{id:merchantId,status:'pending'}});}
});
router.get('/MerchantActivate',(req,res)=>res.redirect('/Login#invite='+encodeURIComponent(String(req.query.token||''))));
export default router;
