import {inspectLeads,myLeadPlace,leadState,rotateLocked} from './lead-distribution.js';
import {earlierIntent} from './intent-business.js';
import {formatMoney,orderCurrency} from '../shared/currency.js';
import {validateBranding,brandReceipt} from './receipt-branding.js';
import {Router} from 'express';
import crypto from 'node:crypto';
import pool from './db.js';
import {requireAuth,requireAdmin} from './auth.js';
import {sendDealerInvite} from './communication-workflows.js';
import {get,list,put,transaction,audit,scope,parse,text,fields,fail,route,throttle,admins} from './workflow-store.js';
const router=Router();
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function receiptHtml(order,merchant){
  const currency=orderCurrency(order),money=n=>formatMoney(Number(n)||0,currency);
  return `<article style="padding:24px;font-family:system-ui;color:#172033"><h2>${escape(merchant.business_name||merchant.display_name||'Merchant')}</h2>${order.is_demo ? '<p>Demo receipt · Simulated payment · No funds moved</p>' : ''}<p>Receipt ${escape(order.order_number||order.id)}</p><p>${escape(order.created_date||'')}</p><hr><ul>${(Array.isArray(order.items)?order.items:[]).map(i=>`<li>${escape(i.quantity||1)} × ${escape(i.product_name||i.name||'Item')} — ${money(i.total??i.item_total??Number(i.unit_price??i.price??0)*Number(i.quantity||1))}</li>`).join('')}</ul><hr><p>Subtotal: ${money(order.subtotal)}</p>${Number(order.discount_amount)>0?'<p>Discount: −'+money(order.discount_amount)+'</p>':''}<p>Tax: ${money(order.tax??order.tax_amount)}</p>${Number(order.surcharge_amount)>0?'<p>'+escape(order.surcharge_label||'Card surcharge')+': '+money(order.surcharge_amount)+'</p>':''}<p>Tip: ${money(order.tip??order.tip_amount)}</p><h3>Total: ${escape(formatMoney(Number(order.total)||0,currency,{showCode:true}))}</h3><p>Payment: ${escape(order.payment_method||'')} · ${escape(order.payment_status||order.status||'')}</p></article>`;
}
router.post('/api/functions/saveReceiptBranding',requireAuth,route(async req=>transaction(pool,async db=>{
  const id=req.body?.merchant_id;
  scope(req,'merchant',id);
  if(req.merchantPreview && req.merchantContext?.merchant_id!==id) throw fail(403,'Merchant mismatch');
  const merchant=await get(db,'Merchant',id,true);
  if(!merchant) throw fail(404,'Merchant not found');
  const branding=validateBranding(req.body);
  await put(db,'Merchant',{...merchant,receipt_branding:branding},true);
  await audit(db,req,'receipt.branding','Merchant',id,{mode:branding.mode});
  return {success:true,branding};
})));
router.post('/api/functions/getPublicReceipt',throttle(30),route(async req=>{
  const id=text(req.body?.order_id,100);
  // Receipt URLs are bearer capabilities: only non-sequential, high-entropy IDs are public.
  if(!/^[a-f0-9-]{36}$/i.test(id)&&!/^[a-f0-9]{24}$/i.test(id))throw fail(404,'Receipt not found');
  const order=await get(pool,'Order',id);
  const simulated=order?.is_demo===true && order.payment_status==='simulated' && order.payment_details?.no_funds_moved===true;
  if(!order||!simulated&&!['paid','completed','refunded'].includes(order.payment_status||order.status))throw fail(404,'Receipt not found');
  const merchant=await get(pool,'Merchant',order.merchant_id)||{};
  return {success:true,receipt_html:await brandReceipt(receiptHtml(order,merchant),merchant.receipt_branding ? validateBranding(merchant.receipt_branding) : null,id)};
}));
router.post('/api/functions/createReservation',throttle(6),route(async req=>transaction(pool,async db=>{
  const b=req.body||{},merchant=await get(db,'Merchant',b.merchant_id,true);
  if(!merchant||merchant.status!=='active')throw fail(404,'Merchant not available');
  if(merchant.settings?.reservations?.enabled===false||merchant.online_reservations_enabled===false)throw fail(409,'Online reservations are unavailable for this merchant');
  const date=text(b.reservation_date,10),time=text(b.reservation_time,5),party=Number(b.party_size);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!Number.isInteger(party)||party<1||party>100||!text(b.customer_name,160))throw fail(400,'Valid name, date, time, and party size required');
  if(date<new Date().toISOString().slice(0,10)||date>new Date(Date.now()+366*86400000).toISOString().slice(0,10)||Number(time.slice(0,2))<11||time>'21:30')throw fail(400,'Choose an available future reservation time');
  const reservations=(await list(db,'Reservation')).filter(r=>r.merchant_id===merchant.id&&r.reservation_date===date&&!['cancelled','no_show'].includes(r.status));
  const start=Number(time.slice(0,2))*60+Number(time.slice(3));
  const available=(await list(db,'RestaurantTable')).filter(t=>t.merchant_id===merchant.id&&[true,1,'true'].includes(t.is_active)&&Number(t.capacity)>=party&&(!b.table_id||t.id===b.table_id)&&!reservations.some(r=>{const v=String(r.reservation_time||'00:00');const n=Number(v.slice(0,2))*60+Number(v.slice(3));return r.table_id===t.id&&start<n+Number(r.duration_minutes||90)&&n<start+90;}));
  if(!available.length)throw fail(409,'No table is available for that party size and time');
  const reservation=await put(db,'Reservation',{merchant_id:merchant.id,table_id:available[0].id,customer_name:text(b.customer_name,160),customer_phone:text(b.customer_phone,40),customer_email:text(b.customer_email,254),party_size:party,reservation_date:date,reservation_time:time,duration_minutes:90,special_requests:text(b.special_requests,1000),status:'confirmed'});
  return {success:true,reservation:fields(reservation,['id','customer_name','party_size','reservation_date','reservation_time','table_id','status'])};
})));

const privateRead=(req,res,next)=>{res.set('Cache-Control','private, no-store');next();};
router.post('/api/functions/inspectAmbassadorLeads',requireAuth,privateRead,throttle(),route(req=>transaction(pool,db=>inspectLeads(db,req))));
router.post('/api/functions/myLeadLocation',requireAuth,privateRead,throttle(),route(req=>transaction(pool,db=>myLeadPlace(db,req))));
const leadFields=['business_name','contact_name','email','phone','status','source','business_type','estimated_value','notes','tags','next_follow_up','list_id'];
router.post('/api/functions/manageLead',requireAuth,throttle(),route(async req=>transaction(pool,async db=>{
  const b=req.body||{},dealerId=text(b.dealer_id,100),rawAction=text(b.action,50),action=({list_create:'create_list',list_update:'update_list',list_delete:'delete_list',assign_staff:'assign',bulk_assign_staff:'bulk_assign',bulk_set_list:'bulk_move'})[rawAction]||rawAction;scope(req,'dealer',dealerId);
  const owns=r=>r&&String(r.dealer_id||r.ambassador_id||'')===dealerId;
  const own=async(entity,id)=>{const r=await get(db,entity,id,true);if(!owns(r))throw fail(404,'Record not found');return entity==='Lead'?leadState(r,{}):r;};
  if(action==='list'){
    const leads=[],incomplete=[];
    const [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='Lead' AND JSON_UNQUOTE(COALESCE(JSON_EXTRACT(record_json,'$.dealer_id'),JSON_EXTRACT(record_json,'$.ambassador_id')))=? ORDER BY created_at DESC",[dealerId]);
    for(const lead of rows.map(r=>({...parse(r.record_json),id:r.id})).filter(owns)){
      if(earlierIntent(lead)){
        const {intent_url,...record}=lead;
        incomplete.push({...record,business_name:'',contact_name:'',notes:lead.tags?.[0]||'POS inquiry',needs_contact:true});
      }else leads.push(lead);
    }
    return {success:true,leads,incomplete};
  }
  if(action==='list_list')return {success:true,lists:(await list(db,'LeadList')).filter(owns)};
  if(action==='list_earnings')return {success:true,earnings:(await list(db,'StaffEarning')).filter(owns)};
  if(action==='list_staff'){
    const [rows]=await db.query("SELECT id,name,email,role,profile FROM users WHERE role IN ('dealer_staff','dealer_admin')");
    return {success:true,staff:rows.filter(r=>owns(parse(r.profile))).map(r=>({id:r.id,full_name:r.name,email:r.email,role:r.role}))};
  }
  if(['mark_earning_paid','bulk_mark_earnings_paid'].includes(action))throw fail(409,'Use verified payout reconciliation to mark earnings paid; a browser request cannot confirm a payment','PAYOUT_RECONCILIATION_REQUIRED');
  if(req.user.role==='dealer_staff')throw fail(403,'Ambassador administrator permission required');
  if(['add_note','log_call','add_appointment','update_appointment'].includes(action)){
    const lead=await own('Lead',b.lead_id),now=new Date().toISOString();
    if(action==='add_note'||action==='log_call'){
      const note=text(b.note,4000);if(!note)throw fail(400,'Note required');
      const item={id:crypto.randomUUID(),type:action==='add_note'?'note':'call',text:note,timestamp:now,author:req.user.name||req.user.email,user_id:req.user.id};
      lead.activities=[...(Array.isArray(lead.activities)?lead.activities:[]),item].slice(-200);
      if(action==='log_call')lead.last_contacted_at=now;
    }else{
      const appointment=fields(b.appointment||{},['id','date','time','title','notes','status','location','scheduled_at','duration_minutes']);
      if(JSON.stringify(appointment).length>6000)throw fail(400,'Appointment is too large');
      lead.appointments=Array.isArray(lead.appointments)?lead.appointments:[];
      if(action==='add_appointment')lead.appointments.push({...appointment,id:crypto.randomUUID(),status:'scheduled',created_at:now});
      else {const at=lead.appointments.findIndex(a=>a.id===appointment.id);if(at<0)throw fail(404,'Appointment not found');lead.appointments[at]={...lead.appointments[at],...appointment};}
    }
    const updated=await put(db,'Lead',lead,true);await audit(db,req,'lead.'+action,'Lead',lead.id);return {success:true,lead:updated};
  }
  if(['send_invite','bulk_send_invite'].includes(action)){
    const ids=action==='send_invite'?[b.lead_id]:b.lead_ids;if(!Array.isArray(ids)||!ids.length||ids.length>20)throw fail(400,'Select 1 to 20 leads');
    const results=[];
    for(const id of ids){const lead=await own('Lead',id);const sent=await sendDealerInvite(req,dealerId,text(lead.email,254));lead.last_invited_at=new Date().toISOString();lead.invite_status=sent.delivery_status;const updated=await put(db,'Lead',lead,true);results.push({...sent,lead:updated});}
    return action==='send_invite'?results[0]:{success:true,results,sent:results.length,delivery_status:'server_accepted'};
  }
  if(action==='import_leads'){
    if(!Array.isArray(b.leads)||b.leads.length>500)throw fail(400,'Import at most 500 leads');
    const leads=[];for(const item of b.leads){const data=fields(item,leadFields);if(!text(data.business_name,200)||JSON.stringify(data).length>16000)throw fail(400,'Each lead needs a business name and valid content');leads.push(await put(db,'Lead',{...data,dealer_id:dealerId,status:'new',status_changed_at:new Date().toISOString(),import_source:text(b.import_source,200)}));}
    await audit(db,req,'lead.import','Ambassador',dealerId,{count:leads.length});return {success:true,imported:leads.length,leads};
  }
  if(action==='create'||action==='update'){
    const data=fields(b.lead_data||{},leadFields);if(JSON.stringify(data).length>16000)throw fail(400,'Lead content is too large');
    if(data.business_name!==undefined&&!text(data.business_name,200))throw fail(400,'Business name required');
    if(data.estimated_value!==undefined&&(!Number.isFinite(Number(data.estimated_value))||Number(data.estimated_value)<0))throw fail(400,'Invalid lead value');
    const old=action==='update'?await own('Lead',b.lead_id):{};
    if(action==='create'&&!text(data.business_name,200))throw fail(400,'Business name required');
    if(earlierIntent(old)){
      if(!text(data.business_name,200).trim()||data.business_name===old.business_name||
        (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(data.email,254))&&!/^\+?[\d(). -]{8,28}$/.test(text(data.phone,40))))
        throw fail(400,'Enter the business name and a public business email or phone.');
      delete old.intent_url;
    }
    if(old.contact_checked_at)delete data.source;
    if(data.list_id)await own('LeadList',data.list_id);
    const lead=await put(db,'Lead',leadState(old,{...data,dealer_id:dealerId}),action==='update');
    const moved=action==='update'&&lead.status==='dead'&&await rotateLocked(db,lead);
    await audit(db,req,'lead.'+action,'Lead',lead.id);
    return moved?{success:true,reassigned:true}:{success:true,lead};
  }
  if(['delete','bulk_delete'].includes(action)){
    const ids=action==='delete'?[b.lead_id]:b.lead_ids;if(!Array.isArray(ids)||!ids.length||ids.length>100)throw fail(400,'Select 1 to 100 leads');
    for(const id of ids){await own('Lead',id);await db.query("DELETE FROM entity_records WHERE entity_name='Lead' AND id=?",[id]);await audit(db,req,'lead.delete','Lead',id);}
    return {success:true};
  }
  if(['create_list','update_list','delete_list'].includes(action)){
    const data=b.list_data||{},old=action==='create_list'?{}:await own('LeadList',b.list_id);
    if(action==='delete_list'){await db.query("DELETE FROM entity_records WHERE entity_name='LeadList' AND id=?",[old.id]);return {success:true};}
    const name=text(data.name||b.name,160);if(!name)throw fail(400,'List name required');
    const record=await put(db,'LeadList',{...old,name,description:text(data.description,1000),color:text(data.color,30),dealer_id:dealerId},action==='update_list');return {success:true,list:record};
  }
  if(['assign','bulk_assign','bulk_update','bulk_status','bulk_move'].includes(action)){
    const ids=b.lead_ids||[b.lead_id];if(!Array.isArray(ids)||ids.length>100)throw fail(400,'Select at most 100 leads');
    const patch=fields(b.updates||b.lead_data||{},['status','list_id','assigned_to','assigned_staff_id']);
    if(b.staff_id!==undefined)patch.assigned_to=b.staff_id;
    if(b.staff_id!==undefined){patch.assigned_staff_id=b.staff_id;patch.assigned_staff_name=text(b.staff_name,200);const rate=Number(b.commission_rate||0);if(!Number.isFinite(rate)||rate<0||rate>100)throw fail(400,'Commission rate must be between 0 and 100');patch.commission_rate=rate;}
    if(b.status!==undefined)patch.status=b.status;
    if(b.list_id!==undefined)patch.list_id=b.list_id;
    if(patch.list_id)await own('LeadList',patch.list_id);
    const staffId=patch.assigned_to||patch.assigned_staff_id;
    if(staffId){const [r]=await db.query('SELECT profile FROM users WHERE id=? AND status=?',[staffId,'active']);if(!r[0]||!owns(parse(r[0].profile)))throw fail(400,'Staff member is not part of this ambassador account');}
    for(const id of ids){const old=await own('Lead',id);const updated=await put(db,'Lead',leadState(old,patch),true);if(updated.status==='dead')await rotateLocked(db,updated);await audit(db,req,'lead.'+action,'Lead',id,{fields:Object.keys(patch)});}
    return {success:true};
  }
  throw fail(400,'Unknown lead action');
})));

router.post('/api/functions/repairMerchantConnection',requireAuth,route(async req=>{
  const p=parse(req.user.profile),id=req.user.merchant_id||p.merchant_id||p.merchantId;
  if(!id)throw fail(409,'Your account needs a merchant assignment. Contact a platform administrator.');
  scope(req,'merchant',id);const merchant=await get(pool,'Merchant',id);
  if(!merchant)throw fail(409,'Your assigned merchant no longer exists. Contact a platform administrator.');
  return {success:true,merchant_id:id};
}));
export default router;
