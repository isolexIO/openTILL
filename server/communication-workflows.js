import {resolveReferral} from './merchant-referral.js';
import {escapeEmailHtml,invitationLogoHtml} from '../shared/invitation-branding.js';
import {Router} from 'express';
import nodemailer from 'nodemailer';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {list,scope,parse,text,fail,route,throttle,admins,audit} from './workflow-store.js';
const router=Router();
const email=/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/;
export async function sendMail({to,subject,text:body,html}){
  if(!email.test(to)||to.length>254||!subject||/[\r\n]/.test(subject))throw fail(400,'One valid recipient and a subject are required');
  const {SMTP_HOST,SMTP_PORT,SMTP_USER,SMTP_PASS,EMAIL_FROM}=process.env;
  if(!SMTP_HOST||!SMTP_USER||!SMTP_PASS||!EMAIL_FROM)throw fail(503,'Email delivery is not configured','EMAIL_NOT_CONFIGURED');
  const port=Number(SMTP_PORT||587);
  const transport=nodemailer.createTransport({host:SMTP_HOST,port,secure:port===465,requireTLS:port!==465,auth:{user:SMTP_USER,pass:SMTP_PASS},connectionTimeout:10000,socketTimeout:20000});
  try{
    const sent=await transport.sendMail({from:EMAIL_FROM,to,subject,text:body,...(html?{html}:{}),disableFileAccess:true,disableUrlAccess:true});
    if(!sent.accepted?.some(a=>String(a).toLowerCase()===to.toLowerCase()))throw fail(502,'The email server did not accept the recipient');
    return {success:true,delivery_status:'server_accepted',recipient:to,message_id:sent.messageId};
  }finally{transport.close();}
}
export async function sendDealerInvite(req,dealerId,to){
  scope(req,'dealer',dealerId);
  if(req.user.role==='dealer_staff')throw fail(403,'Ambassador administrator permission required');
  const ambassador=await resolveReferral(pool,{dealer_id:dealerId});
  if(!ambassador)throw fail(400,'Valid ambassador required');
  const url='https://main.opentill.io/Home?dealer_id='+encodeURIComponent(ambassador.id);
  const brochure='https://main.opentill.io/Brochure?dealer_id='+encodeURIComponent(ambassador.id);
  const sent=await sendMail({to,subject:'Explore openTILL for your business',text:`You are invited to explore openTILL Payments and the openTILL SMPF point of sale platform.\n\nView the brochure: ${brochure}\n\nGet started: ${url}\n\nQuestions? SMPF@opentill.io · +1 (419) 729-3889`,html:`<div style="max-width:600px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#18181b;"><div style="text-align:center;">${invitationLogoHtml()}</div><h1 style="font-size:24px;">Explore openTILL for your business</h1><p>You are invited to explore openTILL Payments and the openTILL SMPF point of sale platform.</p><p><a href="${escapeEmailHtml(brochure)}">View the brochure</a></p><p><a href="${escapeEmailHtml(url)}" style="display:inline-block;background:#7B2FD6;color:#fff;padding:14px 24px;border-radius:8px;text-decoration:none;font-weight:bold;">Get started</a></p><p>Questions? SMPF@opentill.io · +1 (419) 729-3889</p></div>`});
  await audit(pool,req,'ambassador.invitation.sent','Ambassador',dealerId,{recipient:to,message_id:sent.message_id});return sent;
}
router.post('/api/functions/sendAmbassadorInvite',requireAuth,throttle(10),route(req=>sendDealerInvite(req,text(req.body?.dealer_id,100),text(req.body?.to,254))));
router.post('/api/functions/sendEmail',requireAuth,throttle(10),route(async req=>{
  const b=req.body||{},to=text(b.to,254);
  if(!admins.has(req.user.role)){
    const p=parse(req.user.profile),dealer=p.dealer_id||p.ambassador_id;scope(req,'dealer',dealer);
    if(req.user.role==='dealer_staff')throw fail(403,'Ambassador administrator permission required');
    const merchants=(await list(pool,'Merchant')).filter(m=>String(m.dealer_id||m.ambassador_id||'')===String(dealer));
    if(!merchants.some(m=>String(m.owner_email||'').toLowerCase()===to.toLowerCase()))throw fail(403,'Recipient must be a merchant assigned to your ambassador account');
  }
  const sent=await sendMail({to,subject:text(b.subject,200),text:text(b.text||b.body,50000),html:typeof b.html==='string'?b.html.slice(0,100000):undefined});
  await audit(pool,req,'email.sent','User',req.user.id,{recipient:to,message_id:sent.message_id});return sent;
}));
export default router;
