import {Router} from 'express';
import {createHmac,randomUUID,timingSafeEqual,createHash} from 'node:crypto';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {cardAdmin} from './card-gateways.js';
import {mainSiteRequest,siteAmount} from './site-commerce.js';
import {rejectAdPreview} from './ad-commerce-auth.js';
import {sendMail} from './communication-workflows.js';
import {escapeEmailHtml,invitationLogoHtml} from '../shared/invitation-branding.js';
import {get,put,parse,route,fail,throttle,transaction,audit} from './workflow-store.js';
import {vaultQuote,publicQuote,findVaultReceipt} from './duc-subscription-routes.js';

const now=()=>new Date().toISOString();
const missing=()=>fail(404,'Invoice unavailable. Use the complete link from openTILL.');
const invalid=()=>fail(409,'The invoice changed. Refresh before continuing.');
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
const total=i=>'$'+(i.cents/100).toFixed(2)+' USD';
const sha=s=>createHash('sha256').update(s).digest('hex');
let schema;
export function ensureInvoices(){
  return schema||=pool.query(`CREATE TABLE IF NOT EXISTS site_invoices(
    id CHAR(36) PRIMARY KEY,request_hash CHAR(64) NOT NULL UNIQUE,created_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
    status VARCHAR(16) NOT NULL,check_after BIGINT NULL,record_json JSON NOT NULL,
    INDEX by_status(status,check_after),INDEX recent(created_at)
  ) ENGINE=InnoDB`).catch(e=>{schema=null;throw e;});
}
export function invoiceToken(id,key=process.env.JWT_SECRET){
  if(!key||key.length<32)throw fail(503,'Invoice link service is unavailable.');
  return createHmac('sha256',key).update('openTILL:one-time-invoice:v1:'+id).digest('base64url');
}
function url(i){return 'https://main.opentill.io/PayInvoice?site_invoice='+i.id+'#access='+invoiceToken(i.id);}
export function authorizeLink({invoice_id:id,token}={}){
  if(!uuid(id)||typeof token!=='string'||!/^[a-zA-Z0-9_-]{43}$/.test(token)||
     !timingSafeEqual(Buffer.from(token),Buffer.from(invoiceToken(id))))throw missing();
  return id;
}
async function load(db,id,lock=false){
  if(!uuid(id))throw missing();
  const [[row]]=await db.query('SELECT record_json FROM site_invoices WHERE id=?'+(lock?' FOR UPDATE':''),[id]);
  if(!row)throw missing();
  return parse(row.record_json);
}
async function save(db,i){
  await db.query('UPDATE site_invoices SET status=?,record_json=?,check_after=? WHERE id=?',
    [i.status,JSON.stringify(i),i.status==='open'&&i.quote?Date.now()+45000:null,i.id]);
}
export function invoiceDetails(input){
  if(typeof input.description!=='string'||!input.description.trim()||input.description.length>500||
    /[\u0000-\u001f\u007f]/.test(input.description))throw fail(400,'Enter a one-line description up to 500 characters.');
  const {amount_cents:cents}=siteAmount(input.amount);
  if(cents<50)throw fail(400,'Enter at least $0.50 USD.');
  const due=input.due||null;
  if(due&&(typeof due!=='string'||!/^\d{4}-\d\d-\d\d$/.test(due)||!Number.isFinite(Date.parse(due))||
    new Date(due).toISOString().slice(0,10)!==due))throw fail(400,'Enter a valid due date.');
  if(!uuid(input.request_id)||!['user','customer'].includes(input.kind)||typeof input.recipient!=='string'||
     !input.recipient||input.recipient.length>100)throw fail(400,'Select a registered recipient.');
  return {description:input.description.trim(),cents,due};
}
export function publicInvoice(i){
  return {id:i.id,number:i.number,description:i.description,cents:i.cents,due:i.due,status:i.status,
    paid_at:i.paid_at,method:i.method,amount_duc:i.amount_duc,created_at:i.created_at,
    processing:!!i.site_attempt_id&&i.status==='open',quote:i.status==='open'&&i.quote?publicQuote(i.quote):null};
}
function adminInvoice(i){
  const {quote,site_attempt_id,...details}=i;
  return {...details,processing:i.status==='open'&&!!(site_attempt_id||quote)};
}
export function recipient(row,kind){
  const record=kind==='customer'?parse(row.record_json):row;
  const email=String(record.email||'').trim();
  if(record.is_demo||record.demo_session||record.is_test||record.status&&record.status!=='active')return null;
  return {id:row.id,kind,role:kind==='customer'?'customer':record.role,
    name:String(record.name||record.full_name||'').slice(0,120),
    email:email.length<=254&&/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(email)&&!/@.*\.(invalid|local|test|example)$/i.test(email)?email:null};
}
async function findRecipient(db,kind,id){
  const [[row]]=await db.query(kind==='customer'?
    "SELECT id,record_json FROM entity_records WHERE entity_name='Customer' AND id=? FOR UPDATE":
    "SELECT id,name,email,role,status FROM users WHERE id=? AND status='active' FOR UPDATE",[id]);
  const r=row&&recipient(row,kind);
  if(!r||r.id!==id)throw fail(409,'Choose an active account.');
  return r;
}
async function search(db,value){
  const q=String(value||'').trim().toLowerCase().slice(0,120);
  const [users]=await db.query("SELECT id,name,email,role,status FROM users WHERE status='active' AND LOCATE(?,LOWER(CONCAT_WS(' ',name,email,role,id)))>0 ORDER BY name,id LIMIT 30",[q]);
  const [customers]=await db.query(`SELECT id,record_json FROM entity_records WHERE entity_name='Customer'
    AND LOCATE(?,LOWER(CONCAT_WS(' ',id,JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.name')),
      JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.full_name')),JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.email')))))>0
    ORDER BY created_at DESC LIMIT 30`,[q]);
  return [...users.map(r=>recipient(r,'user')),...customers.map(r=>recipient(r,'customer'))].filter(Boolean);
}
export function invoiceEmail(i){
  const link=url(i),title='openTILL invoice '+i.number+' · '+total(i);
  const due=i.due?'Due '+i.due:'Due on receipt';
  const note='This is a one-time invoice from Isolex Corporation for openTILL. It does not enroll you in a plan or activate a Chip.';
  return {to:i.recipient.email,subject:title,
    text:[title,i.description,due,note,'Review and pay securely',link,'Keep this link private. Never send a password or recovery phrase.'].join('\n\n'),
    html:'<div style="max-width:530px;margin:auto;font:16px Arial;color:#15243a;padding:28px">'+invitationLogoHtml()+
      '<h2>'+escapeEmailHtml(title)+'</h2><p>'+escapeEmailHtml(i.description)+'</p><p>'+due+'</p><p>'+note+'</p>'+
      '<a style="display:inline-block;border-radius:8px;padding:14px 22px;background:#164e63;color:white" href="'+escapeEmailHtml(link)+'">Review and pay invoice</a>'+
      '<p>Keep this link private. Never send a password or recovery phrase.</p></div>'};
}
async function issue(db,req,b){
  const details=invoiceDetails(b),r=await findRecipient(db,b.kind,b.recipient);
  if(r.email!==b.expected_email)throw fail(409,'The recipient email changed. Review it before sending.');
  if(b.send===true&&!r.email)throw fail(409,'This account needs a private link.');
  const hash=sha(req.user.id+':'+b.request_id);
  const [[prior]]=await db.query('SELECT record_json FROM site_invoices WHERE request_hash=? FOR UPDATE',[hash]);
  if(prior){
    const i=parse(prior.record_json);
    if(i.recipient.id!==r.id||i.recipient.kind!==r.kind||i.cents!==details.cents||i.description!==details.description||i.due!==details.due)throw invalid();
    return {i,deliver:false};
  }
  const id=randomUUID(),i={...details,id,recipient:r,number:'OT-'+id.slice(0,8).toUpperCase()+id.slice(-4).toUpperCase(),
    status:'open',created_at:now(),created_by:req.user.id,delivery:'link'};
  invoiceToken(id);
  await db.query('INSERT INTO site_invoices(id,request_hash,status,record_json) VALUES(?,?,?,?)',[id,hash,i.status,JSON.stringify(i)]);
  await audit(db,req,'site.invoice.created','SiteInvoice',id,{recipient_id:r.id,kind:r.kind,cents:i.cents});
  return {i,deliver:b.send===true};
}
export async function manageInvoices(req,db=pool,mail=sendMail){
  cardAdmin(req);rejectAdPreview(req);
  if(!mainSiteRequest(req))throw fail(403,'Manage invoices on main.opentill.io.');
  const b=req.body||{};
  if(db===pool)await ensureInvoices();
  if(b.action==='search')return {items:await search(db,b.query)};
  if(b.action==='list'){
    const page=Number.isSafeInteger(b.page)&&b.page>0&&b.page<100000?b.page:1;
    const [rows]=await db.query('SELECT record_json FROM site_invoices ORDER BY created_at DESC,id DESC LIMIT 26 OFFSET ?',[(page-1)*25]);
    return {items:rows.slice(0,25).map(row=>adminInvoice(parse(row.record_json))),more:rows.length>25};
  }
  const result=await transaction(db,async conn=>{
    let i;
    if(b.action==='create'){
      const issueResult=await issue(conn,req,b);i=issueResult.i;
      if(!issueResult.deliver)return {i};
    }else{
      i=await load(conn,b.id,true);
      if(i.status!=='open')throw invalid();
      if(b.action==='link'){
        await audit(conn,req,'site.invoice.link','SiteInvoice',i.id);
        return {i,link:url(i)};
      }
      if(b.action==='void'){
        if(i.site_attempt_id||i.quote||i.delivery==='sending')throw fail(409,'Resolve pending payment or email delivery before voiding.');
        i.status='void';i.voided_at=now();await save(conn,i);
        await audit(conn,req,'site.invoice.void','SiteInvoice',i.id);
        return {i};
      }
      if(b.action!=='resend')throw fail(400,'Invalid invoice action.');
      const r=await findRecipient(conn,i.recipient.kind,i.recipient.id);
      if(!r.email||r.email!==i.recipient.email||r.email!==b.expected_email)throw invalid();
      if(Date.parse(i.email_started)>Date.now()-60000)throw fail(429,'Wait a minute before resending.');
    }
    i.delivery='sending';i.email_started=now();await save(conn,i);
    await audit(conn,req,'site.invoice.email.requested','SiteInvoice',i.id);
    return {i,deliver:true};
  });
  let {i}=result;
  if(result.deliver){
    let delivery='unconfirmed';
    try{if((await mail(invoiceEmail(i)))?.delivery_status==='server_accepted')delivery='server_accepted';}catch{/* Keep the invoice and allow an explicit resend. */}
    i=await transaction(db,async conn=>{
      const current=await load(conn,i.id,true);
      if(current.email_started===i.email_started){
        current.delivery=delivery;await save(conn,current);
        await audit(conn,req,'site.invoice.email.'+delivery,'SiteInvoice',i.id);
      }
      return current;
    });
  }
  return {invoice:adminInvoice(i),link:result.link};
}
function open(i){
  if(i.status!=='open'||i.site_attempt_id)throw invalid();
}
export const siteInvoice={
 ensure:ensureInvoices,
 async locate(db,req){
   const i=await load(db,authorizeLink(req.body),true);
   return {i,id:i.id,owner:i.recipient.kind+':'+i.recipient.id,attempt:i.site_attempt_id};
 },
 async reserve(db,req,{i},a){
   open(i);
   if(i.quote)throw fail(409,'Check your DUC quote first.');
   i.site_attempt_id=a.id;await save(db,i);
   return {amount:(i.cents/100).toFixed(2)};
 },
 async finish(db,req,a,receipt){
   const i=await load(db,a.target_id,true);
   if(i.status!=='open'||i.site_attempt_id!==a.id||i.cents!==a.amount_cents||a.owner!==i.recipient.kind+':'+i.recipient.id)throw invalid();
   if(receipt.status==='expired')i.site_attempt_id=null;
   else if(receipt.status==='paid')Object.assign(i,{status:'paid',method:a.provider||'moonpay_site',paid_at:now(),signature:receipt.signature});
   else throw invalid();
   await save(db,i);
 }
};
export async function verifyInvoice(i,db=pool,lookup=findVaultReceipt){
  if(i.status!=='open'||!i.quote)return i;
  const q=i.quote,signature=await lookup(q);
  if(!signature&&Date.parse(q.expires_at)+90000>Date.now())return i;
  return transaction(db,async conn=>{
    const row=await load(conn,i.id,true);
    if(row.status==='paid')return row;
    open(row);
    if(!row.quote||row.quote.reference!==q.reference||q.invoice_id!==row.id||siteAmount(q.usd_amount).amount_cents!==row.cents)throw invalid();
    if(signature){
      if(await get(conn,'SolanaPaymentReceipt',signature,true))throw invalid();
      await put(conn,'SolanaPaymentReceipt',{id:signature,reference:q.reference,invoice_id:i.id,provider:'duc_site_invoice'});
      Object.assign(row,{status:'paid',method:'duc',amount_duc:q.amount,paid_at:now(),signature});
      await audit(conn,{ip:null},'site.invoice.duc.paid','SiteInvoice',i.id,{signature});
    }else{
      row.last_expired_reference=q.reference;
      row.quote=null;
    }
    await save(conn,row);
    return row;
  });
}
export async function checkDueInvoices(){
  await ensureInvoices();
  const [rows]=await pool.query("SELECT record_json FROM site_invoices WHERE status='open' AND check_after<=? ORDER BY check_after LIMIT 5",[Date.now()]);
  for(const row of rows){
    const i=parse(row.record_json);
    await pool.query('UPDATE site_invoices SET check_after=? WHERE id=? AND check_after IS NOT NULL',[Date.now()+60000,i.id]);
    try{await verifyInvoice(i);}catch{/* An unavailable RPC never proves nonpayment. */}
  }
}
export async function receiveInvoice(req){
  rejectAdPreview(req);
  const id=authorizeLink(req.body);
  await ensureInvoices();
  const {action}=req.body;
  if(action==='read')return {invoice:publicInvoice(await load(pool,id))};
  if(action==='check'){
    const current=await load(pool,id);
    if(current.status==='paid')return {status:'paid'};
    if(current.quote&&current.quote.reference!==req.body.reference)throw invalid();
    const i=await verifyInvoice(current);
    return {status:i.status==='paid'?'paid':i.quote?'pending':'expired'};
  }
  if(action!=='quote')throw fail(400,'Select an invoice action.');
  return transaction(pool,async db=>{
    const i=await load(db,id,true);
    open(i);
    if(i.quote){
      if(Date.parse(i.quote.expires_at)<=Date.now())throw fail(409,'Check the expired quote before requesting another.');
      return {quote:publicQuote(i.quote)};
    }
    i.quote=await vaultQuote(db,{id:i.id,invoice_number:i.number,amount:i.cents/100},true);
    await save(db,i);
    await audit(db,req,'site.invoice.duc.quoted','SiteInvoice',id,{reference:i.quote.reference});
    return {quote:publicQuote(i.quote)};
  });
}
const router=Router();
router.post('/api/site-invoices/admin',requireAuth,throttle(75),route(req=>manageInvoices(req)));
router.post('/api/site-invoices/payment',throttle(50),route(receiveInvoice));
export default router;
