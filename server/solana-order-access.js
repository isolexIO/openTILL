import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import {get,scope,fail} from './workflow-store.js';

const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const isFuture=value=>Number.isFinite(Date.parse(value))&&Date.parse(value)>Date.now();

// POS records are private. Invoice and online checkout use separate, purpose-bound capabilities.
export async function authorizeSolanaOrder(req,order,db){
 if(!order?.merchant_id)throw fail(404,'Order not found');
 if(req.merchantPreview||req.merchantContext||req.user?.is_impersonating||req.user?.demo_session)throw fail(403,'Live payments are unavailable in merchant preview or demo sessions');
 if(req.user){scope(req,'merchant',order.merchant_id);return {kind:'merchant'};}

 if(req.body?.mobile_access_token){
  const secret=process.env.JWT_SECRET;
  if(typeof secret!=='string'||secret.length<32)throw fail(503,'Mobile session configuration unavailable');
  let proof;
  try{proof=jwt.verify(req.body.mobile_access_token,secret,{issuer:'opentill-smpf',audience:'mobile-station',algorithms:['HS256']});}catch{throw fail(401,'Open the station link and unlock it again');}
  if(!proof||typeof proof!=='object'||typeof proof.station_id!=='string'||!proof.station_id||proof.station_id.length>100)throw fail(401,'Invalid mobile station session');
  const station=await get(db,'Station',proof.station_id);
  if(!station||station.mobile_access_enabled!==true||station.is_active===false||!/^[a-f0-9]{64}$/.test(station.mobile_station_token||'')||digest(station.mobile_station_token)!==proof.link_hash||Number(station.mobile_session_version||0)!==proof.version||station.mobile_token_expires_at&&!isFuture(station.mobile_token_expires_at))throw fail(401,'Mobile station session has been revoked or expired');
  if(proof.cashier!==true||station.allow_mobile_cashier_controls!==true)throw fail(403,'Unlock the station before starting a payment');
  if(String(proof.merchant_id||'')!==String(station.merchant_id)||String(order.merchant_id)!==String(station.merchant_id)||String(order.station_record_id||'')!==String(station.id)||String(order.station_id||'')!==String(station.station_id||''))throw fail(403,'Order outside authorized merchant or station');
  return {kind:'mobile',station_id:station.id};
 }

 const pairingId=req.body?.pairing_id,token=req.get?.('x-device-token')||req.headers?.['x-device-token'];
 if(!/^[a-f0-9-]{36}$/.test(pairingId||'')||!/^[a-f0-9]{64}$/.test(token||''))throw fail(401,'Authenticated merchant or paired customer display required');
 const pairing=await get(db,'DevicePairing',pairingId);
 if(!pairing||pairing.status!=='paired'||!isFuture(pairing.expires_at)||!/^[a-f0-9]{64}$/.test(pairing.token_hash||'')||!crypto.timingSafeEqual(Buffer.from(digest(token)),Buffer.from(pairing.token_hash)))throw fail(401,'Device pairing invalid or expired');
 if(pairing.device_type!=='customer_display'||String(pairing.merchant_id)!==String(order.merchant_id)||!pairing.station_id||String(pairing.station_id)!==String(order.station_id||''))throw fail(403,'Order outside authorized customer display');
 if(!['ready_for_payment','payment_in_progress'].includes(order.status))throw fail(409,'Order is not ready for customer payment');
 return {kind:'display',pairing_id:pairingId};
}
