import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {audit,fail,list,parse,route,scope,transaction} from './workflow-store.js';
const router=Router(),roots=new Set(['root_admin','super_admin']);
export async function initializeDUCPlatformPayouts(){await pool.query(`CREATE TABLE IF NOT EXISTS duc_platform_payout_requests (
 id CHAR(36) PRIMARY KEY,user_id CHAR(36) NOT NULL,subject_type VARCHAR(20) NOT NULL,subject_id VARCHAR(100) NOT NULL,
 wallet_address VARCHAR(44) NOT NULL,network VARCHAR(20) NOT NULL DEFAULT 'mainnet-beta',token VARCHAR(10) NOT NULL DEFAULT 'DUC',
 status VARCHAR(40) NOT NULL DEFAULT 'awaiting_earnings_review',active_key VARCHAR(100) NULL UNIQUE,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,INDEX(user_id)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);}
function noPreview(req,res,next){if(req.merchantPreview||req.merchantContext||req.demoSession)return res.status(403).json({error:'Exit merchant/demo sessions before using platform payouts'});next();}
export async function payoutOwner(req,db=pool){
 const [[user]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=?',[req.user.id]);
 if(!user||user.status!=='active')throw fail(403,'Active account required');
 const p=parse(user.profile);if(p.is_demo||p.demo_session_id)throw fail(403,'Demo accounts cannot receive payouts');
 let type,record;
 if(user.role==='builder'){type='Builder';record=(await list(db,type)).find(r=>r.user_id===user.id);}
 else if(['ambassador','dealer_admin'].includes(user.role)){type='Ambassador';const id=p.dealer_id||p.ambassador_id;scope({...req,user},'dealer',id);record=(await list(db,type)).find(r=>r.id===id||r.legacy_dealer_id===id);}
 else throw fail(403,'Builder or ambassador account owner permission required');
 if(!record||record.is_demo||record.is_deleted||['deleted','suspended','disabled','archived'].includes(record.status))throw fail(403,'Eligible platform profile required');
 const wallet=p.smpf_wallet_address||p.solana_wallet_address;let address=null;
 if(wallet){try{address=new PublicKey(wallet).toBase58();}catch{throw fail(409,'Link a valid Solana SMPF wallet');}const [[proof]]=await db.query('SELECT wallet_address FROM user_wallets WHERE user_id=? AND BINARY wallet_address=BINARY ?',[user.id,address]);if(!proof)address=null;}
 return {user,type,record,wallet:address};
}
router.post('/api/functions/getDUCPlatformPayoutStatus',requireAuth,noPreview,route(async req=>{
 const own=await payoutOwner(req),[requests]=await pool.query('SELECT id,wallet_address,status,created_at,token,network FROM duc_platform_payout_requests WHERE user_id=? ORDER BY created_at DESC LIMIT 100',[own.user.id]);
 return {success:true,provider:'duc',wallet_address:own.wallet,requests,execution_enabled:false,reason:'Payouts require verified earnings and a separately authorized, funded DUC transfer. Linking a wallet or requesting review does not authorize or execute a payout.'};
}));
router.post('/api/functions/requestDUCPlatformPayoutReview',requireAuth,noPreview,route(req=>transaction(pool,async db=>{
 const own=await payoutOwner(req,db);if(!own.wallet)throw fail(409,'Link your SMPF wallet with a fresh ownership signature first');
 // The review is not a withdrawal or a new earned balance. Never accept a client amount.
 if(req.body?.amount!==undefined||req.body?.wallet_address!==undefined)throw fail(400,'Payout amounts and destinations cannot be supplied by the browser');
 const key='platform:'+own.user.id,id=randomUUID();await db.query('INSERT IGNORE INTO duc_platform_payout_requests (id,user_id,subject_type,subject_id,wallet_address,active_key) VALUES (?,?,?,?,?,?)',[id,own.user.id,own.type,own.record.id,own.wallet,key]);
 const [[request]]=await db.query('SELECT id,wallet_address,status FROM duc_platform_payout_requests WHERE active_key=?',[key]);
 if(request.wallet_address!==own.wallet)throw fail(409,'The existing payout request uses your previous verified wallet. An administrator must reconcile it before changing the destination');
 await audit(db,req,'duc.platform_payout.review_requested',own.type,own.record.id,{request_id:request.id,provider:'duc',execution:false});return {success:true,request};
})));
router.post('/api/functions/getDUCPlatformPayoutQueue',requireAuth,noPreview,route(async req=>{if(!roots.has(req.user.role))throw fail(403,'Super Admin permission required');const [requests]=await pool.query('SELECT id,user_id,subject_type,subject_id,wallet_address,status,created_at,token,network FROM duc_platform_payout_requests ORDER BY created_at DESC LIMIT 1000');return {success:true,requests,execution_enabled:false};}));
export default router;
