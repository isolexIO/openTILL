import {Connection,Transaction} from '@solana/web3.js';
import {getSnsDomainKeySync} from '@bonfida/spl-name-service';
import pool from './db.js';
import {get,put,transaction,audit,scope,parse,fail} from './workflow-store.js';
import {SNS_PARENT,SNS_AUTHORITY,SNS_MAINNET_GENESIS,snsLabel,snsKey,snsUserSigned,snsAuthoritySigned} from './sns-policy.js';
import {getSNSReadiness,buildUserPaidSNS,verifySNSName,buildSNSAuthorityTransfer,getSNSParentPayment,verifySNSAuthorityState,verifySNSParentRecords} from './sns-chain.js';

const roots=new Set(['root_admin','super_admin']);
const kinds={ambassador:'Ambassador',merchant:'Merchant',builder:'Builder'};
const rpc=()=>new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com','finalized');
const ineligible=r=>!r||r.is_demo||r.demo_session_id||r.is_deleted||['suspended','deleted','inactive','disabled'].includes(r.status);
function normalSession(req){if(req.actor||req.merchantPreview||req.merchantContext||req.demoSession||req.user?.is_impersonating||req.user?.demo_session||parse(req.user?.profile).is_demo)throw fail(403,'Exit preview and demo sessions before registering names');}
export function requireSNSRoot(req){normalSession(req);if(!roots.has(req.user?.role))throw fail(403,'Super Admin permission required');}
async function account(req,db,lock=false){
  normalSession(req);
  if(!req.user)throw fail(401,'Sign-in required');
  const type=String(req.body?.owner_type||''),kind=kinds[type];
  if(!kind)throw fail(400,'Choose an ambassador, merchant or builder');
  const record=await get(db,kind,req.body?.owner_id,lock);
  if(ineligible(record))throw fail(403,'Eligible account required');
  if(!roots.has(req.user.role)){
    if(type==='builder'){if(record.user_id!==req.user.id)throw fail(403,'Builder permission required');}
    else{if(req.user.role==='admin')throw fail(403,'Account permission required');scope(req,type==='ambassador'?'dealer':'merchant',record.id);}
  }
  return {type,kind,record};
}
export const snsRegistrationView=r=>r?{label:r.label,domain:r.label+'.'+SNS_PARENT,wallet:r.wallet,status:r.status,signature:r.signature||null,mode:r.registration_mode||'legacy',authority:r.authority||null,code:r.error_code||null}:null;
const recordLabel=record=>typeof record.type==='string'&&record.type.trim()?record.type:'Custom record';
const setupView=r=>r?{status:r.status,authority:r.authority,signature:r.signature||null,last_valid_block_height:Number(r.last_height),payment_address:r.payment_address||null,parent_record_address:r.parent_record_address||null,preserved_records:r.records_json?parse(r.records_json).map(recordLabel):null,code:r.error_code||null}:null;
function setupRecords(r){
  let records;try{records=r.records_json?parse(r.records_json):null;}catch{}
  if(!Array.isArray(records))throw fail(409,'This older authority preparation did not preserve profile records. Wait for it to expire, then prepare again.','SNS_AUTHORITY_RECORDS_UNVERIFIED');
  return records;
}
const readinessView=r=>({...r,ready:r.can_register===true});
const encode=tx=>tx.serialize({requireAllSignatures:false,verifySignatures:true}).toString('base64');
function exactFinalizedTransaction(r,tx){
  try{return Boolean(tx?.transaction?.signatures?.[0]===r.signature&&r.unsigned_tx&&Buffer.from(tx.transaction.message.serialize()).equals(Transaction.from(Buffer.from(r.unsigned_tx,'base64')).serializeMessage()));}
  catch{return false;}
}

export async function initializeSNS(db=pool){
  await db.query(`CREATE TABLE IF NOT EXISTS sns_registrations(entity_type VARCHAR(20) NOT NULL,entity_id VARCHAR(100) NOT NULL,label VARCHAR(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL UNIQUE,wallet VARCHAR(50) NOT NULL,status VARCHAR(30) NOT NULL DEFAULT 'requested',unsigned_tx TEXT NULL,last_height BIGINT NULL,signature VARCHAR(100) NULL UNIQUE,requested_by VARCHAR(100) NOT NULL,approved_by VARCHAR(100) NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,PRIMARY KEY(entity_type,entity_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  const [columns]=await db.query('SHOW COLUMNS FROM sns_registrations'),names=new Set(columns.map(c=>c.Field));
  for(const [name,definition] of Object.entries({signed_tx:'TEXT NULL',authority:'VARCHAR(50) NULL',registration_mode:'VARCHAR(20) NULL',quote_json:'TEXT NULL',error_code:'VARCHAR(80) NULL',last_checked_at:'BIGINT NOT NULL DEFAULT 0'}))
    if(!names.has(name))await db.query(`ALTER TABLE sns_registrations ADD COLUMN ${name} ${definition}`);
  await db.query(`CREATE TABLE IF NOT EXISTS sns_registration_history(signature VARCHAR(100) NOT NULL PRIMARY KEY,entity_type VARCHAR(20) NOT NULL,entity_id VARCHAR(100) NOT NULL,label VARCHAR(180) NOT NULL,wallet VARCHAR(50) NOT NULL,unsigned_tx TEXT NOT NULL,signed_tx TEXT NULL,last_height BIGINT NOT NULL,outcome VARCHAR(80) NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS sns_authority_setup(id TINYINT NOT NULL PRIMARY KEY,authority VARCHAR(50) NOT NULL,status VARCHAR(30) NOT NULL,unsigned_tx TEXT NOT NULL,signed_tx TEXT NULL,signature VARCHAR(100) NULL UNIQUE,last_height BIGINT NOT NULL,quote_json TEXT NOT NULL,payment_address VARCHAR(50) NOT NULL,parent_record_address VARCHAR(50) NOT NULL,error_code VARCHAR(80) NULL,requested_by VARCHAR(100) NOT NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS sns_authority_history(signature VARCHAR(100) NOT NULL PRIMARY KEY,authority VARCHAR(50) NOT NULL,unsigned_tx TEXT NOT NULL,signed_tx TEXT NOT NULL,payment_address VARCHAR(50) NOT NULL,last_height BIGINT NOT NULL,outcome VARCHAR(80) NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  for(const table of ['sns_authority_setup','sns_authority_history']){
    const [fields]=await db.query(`SHOW COLUMNS FROM ${table}`);
    if(!fields.some(field=>field.Field==='records_json'))await db.query(`ALTER TABLE ${table} ADD COLUMN records_json TEXT NULL`);
  }
}

export function createSNSService(options={}){
  const dbpool=options.pool||pool,connection=options.connection||rpc,readiness=options.readiness||getSNSReadiness,build=options.build||buildUserPaidSNS,verifyName=options.verifyName||verifySNSName,verifySigned=options.verifySigned||snsUserSigned,buildAuthority=options.buildAuthority||buildSNSAuthorityTransfer,verifyAuthoritySigned=options.verifyAuthoritySigned||snsAuthoritySigned,readParentPayment=options.readParentPayment||getSNSParentPayment,verifyAuthorityState=options.verifyAuthorityState||verifySNSAuthorityState,verifyParentRecords=options.verifyParentRecords||verifySNSParentRecords,now=options.now||Date.now;
  const read=async(db,type,id,lock=false)=>(await db.query('SELECT * FROM sns_registrations WHERE entity_type=? AND entity_id=?'+(lock?' FOR UPDATE':''),[type,id]))[0][0];
  const readSetup=async(db,lock=false)=>(await db.query('SELECT * FROM sns_authority_setup WHERE id=1'+(lock?' FOR UPDATE':'')))[0][0];
  const ready=async c=>readinessView(await readiness(c));
  async function requireReady(c){const a=await ready(c);if(!a.ready)throw fail(503,a.reason||'Automatic SNS registration needs its parent authority configured.',a.code||'SNS_SETUP_REQUIRED');return a;}
  async function mainnet(c){if(await c.getGenesisHash()!==SNS_MAINNET_GENESIS)throw fail(409,'SNS registration requires Solana mainnet','SNS_WRONG_NETWORK');}
  const noName=async(c,r)=>!await c.getAccountInfo(getSnsDomainKeySync(r.label+'.opentill').pubkey,'finalized');
  async function mark(r,status,code){await dbpool.query("UPDATE sns_registrations SET status=?,error_code=?,last_checked_at=? WHERE entity_type=? AND entity_id=? AND signature=? AND status<>'active'",[status,code,now(),r.entity_type,r.entity_id,r.signature]);return await read(dbpool,r.entity_type,r.entity_id);}

  async function reconcile(r,c=connection()){
    if(!r?.signature||r.status==='active')return {success:true,status:r?.status||'requested',registration:snsRegistrationView(r)};
    await dbpool.query('UPDATE sns_registrations SET last_checked_at=? WHERE entity_type=? AND entity_id=? AND signature=?',[now(),r.entity_type,r.entity_id,r.signature]);
    await mainnet(c);
    const s=(await c.getSignatureStatuses([r.signature],{searchTransactionHistory:true})).value[0];
    if(s?.confirmationStatus==='finalized'){
      const tx=await c.getTransaction(r.signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
      if(!tx)return {success:true,status:'submitted',registration:snsRegistrationView(r)};
      if(!exactFinalizedTransaction(r,tx)){r=await mark(r,'needs_attention','SNS_TRANSACTION_PROOF_MISMATCH');return {success:true,status:r.status,registration:snsRegistrationView(r)};}
      if(!tx.meta)return {success:true,status:'submitted',registration:snsRegistrationView(r)};
      if(s.err||tx.meta.err!==null){
        if(s.err&&tx.meta.err&&await noName(c,r)){
          if(await c.getBlockHeight('finalized')<=Number(r.last_height))return {success:true,status:'submitted',registration:snsRegistrationView(r)};
          r=await mark(r,'retryable','SNS_TRANSACTION_FAILED');
        }else r=await mark(r,'needs_attention','SNS_TRANSACTION_FAILED');
        return {success:true,status:r.status,registration:snsRegistrationView(r)};
      }
      try{await verifyName(c,r.label,r.wallet);}catch(e){if(e.status!==409||!String(e.code||'').startsWith('SNS_'))throw e;r=await mark(r,'needs_attention','SNS_OWNER_OR_PARENT_MISMATCH');return {success:true,status:r.status,registration:snsRegistrationView(r)};}
      await transaction(dbpool,async db=>{
        const kind=kinds[r.entity_type],record=await get(db,kind,r.entity_id,true),fresh=await read(db,r.entity_type,r.entity_id,true);
        if(!fresh||fresh.signature!==r.signature||fresh.unsigned_tx!==r.unsigned_tx)throw fail(409,'Registration changed during confirmation');
        if(fresh.status==='active')return;
        if(ineligible(record)){await db.query("UPDATE sns_registrations SET status='needs_attention',error_code='SNS_ACCOUNT_INELIGIBLE',last_checked_at=? WHERE entity_type=? AND entity_id=?",[now(),r.entity_type,r.entity_id]);return;}
        await db.query("UPDATE sns_registrations SET status='active',error_code=NULL,last_checked_at=? WHERE entity_type=? AND entity_id=?",[now(),r.entity_type,r.entity_id]);
        await put(db,kind,{...record,sns_subdomain:r.label,sns_subdomain_parent:SNS_PARENT,sns_subdomain_status:'active',sns_subdomain_wallet:r.wallet,sns_subdomain_signature:r.signature},true);
        await audit(db,{user:{id:fresh.requested_by}},'sns.finalized',kind,r.entity_id,{domain:r.label+'.'+SNS_PARENT,signature:r.signature});
      });
      r=await read(dbpool,r.entity_type,r.entity_id);
      return {success:true,status:r.status,registration:snsRegistrationView(r)};
    }
    if(!s&&await c.getBlockHeight('finalized')>Number(r.last_height)){
      if(!await c.getTransaction(r.signature,{commitment:'finalized',maxSupportedTransactionVersion:0})){
        const absent=await noName(c,r);r=await mark(r,absent?'retryable':'needs_attention',absent?'SNS_TRANSACTION_EXPIRED':'SNS_NAME_EXISTS');return {success:true,status:r.status,registration:snsRegistrationView(r)};
      }
    }
    await dbpool.query('UPDATE sns_registrations SET last_checked_at=? WHERE entity_type=? AND entity_id=? AND signature=?',[now(),r.entity_type,r.entity_id,r.signature]);
    return {success:true,status:'submitted',registration:snsRegistrationView(r)};
  }

  const service={
    reconcile,
    async status(req){
      const a=await account(req,dbpool),c=connection();let r=await read(dbpool,a.type,a.record.id);
      if(r?.status==='submitted')try{await reconcile(r,c);r=await read(dbpool,a.type,a.record.id);}catch{/* A read-only status outage must not create a replacement transaction. */}
      const automation=await ready(c);
      return {success:true,parent:SNS_PARENT,authority:automation.authority,automation,can_approve:roots.has(req.user.role),registration:snsRegistrationView(r)};
    },
    async request(req){
      await account(req,dbpool);await requireReady(connection());
      return transaction(dbpool,async db=>{
        const a=await account(req,db,true),label=snsLabel(req.body.label),wallet=snsKey(req.body.wallet).toBase58(),old=await read(db,a.type,a.record.id,true);
        if(old){if(old.label===label&&old.wallet===wallet)return {success:true,registration:snsRegistrationView(old)};throw fail(409,'This account already has a registration. Use its saved name and wallet.');}
        try{await db.query('INSERT INTO sns_registrations(entity_type,entity_id,label,wallet,requested_by,registration_mode) VALUES(?,?,?,?,?,?)',[a.type,a.record.id,label,wallet,req.user.id,'user_paid']);}
        catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'That name is already reserved by another account');throw e;}
        await audit(db,req,'sns.requested',a.kind,a.record.id,{domain:label+'.'+SNS_PARENT,wallet,mode:'user_paid'});
        return {success:true,registration:snsRegistrationView({label,wallet,status:'requested',registration_mode:'user_paid'})};
      });
    },
    async prepare(req){
      await account(req,dbpool);const c=connection(),automation=await requireReady(c);
      return transaction(dbpool,async db=>{
        const a=await account(req,db,true),r=await read(db,a.type,a.record.id,true);
        if(!r||!['requested','prepared','retryable'].includes(r.status))throw fail(409,'Create a registration first. A submitted transaction must be checked before trying again.');
        if(snsKey(req.body.wallet).toBase58()!==r.wallet)throw fail(403,'Connect the wallet saved for this registration. It pays the fees and owns the name.');
        if(r.wallet===automation.authority)throw fail(403,'Use your account wallet; the SNS authority cannot pay for a registration.');
        const height=await c.getBlockHeight('finalized');
        if(r.status==='prepared'&&height<=Number(r.last_height)){
          if(r.registration_mode!=='user_paid'||r.authority!==automation.authority)throw fail(409,'The previous preparation must expire before switching to automatic registration.');
          return {success:true,transaction:r.unsigned_tx,registration:snsRegistrationView(r),quote:parse(r.quote_json),last_valid_block_height:Number(r.last_height)};
        }
        if(!await noName(c,r))throw fail(409,'That name already exists on-chain; its owner must be reconciled.','SNS_NAME_EXISTS');
        // A submitted transaction reaches retryable only after finalized absence or failure proof.
        if(r.signature)await db.query('INSERT IGNORE INTO sns_registration_history(signature,entity_type,entity_id,label,wallet,unsigned_tx,signed_tx,last_height,outcome) VALUES(?,?,?,?,?,?,?,?,?)',[r.signature,r.entity_type,r.entity_id,r.label,r.wallet,r.unsigned_tx,r.signed_tx,Number(r.last_height),r.error_code||r.status]);
        const result=await build(c,r.label,r.wallet),encoded=encode(result.tx),quote=result.fee_quote;
        if(result.authority!==automation.authority)throw fail(409,'SNS authority changed. Prepare again.');
        await db.query("UPDATE sns_registrations SET status='prepared',unsigned_tx=?,last_height=?,authority=?,quote_json=?,registration_mode='user_paid',signed_tx=NULL,signature=NULL,error_code=NULL,approved_by=NULL WHERE entity_type=? AND entity_id=?",[encoded,result.lastValidBlockHeight,result.authority,JSON.stringify(quote),a.type,a.record.id]);
        const saved={...r,status:'prepared',unsigned_tx:encoded,last_height:result.lastValidBlockHeight,authority:result.authority,registration_mode:'user_paid',signature:null,error_code:null};
        await audit(db,req,'sns.prepared',a.kind,a.record.id,{domain:r.label+'.'+SNS_PARENT,wallet:r.wallet,authority:result.authority,mode:'user_paid',total_lamports:quote.total_lamports});
        return {success:true,transaction:encoded,registration:snsRegistrationView(saved),quote,last_valid_block_height:result.lastValidBlockHeight};
      });
    },
    async submit(req){
      await account(req,dbpool);const c=connection();
      const saved=await transaction(dbpool,async db=>{
        const a=await account(req,db,true),r=await read(db,a.type,a.record.id,true);
        if(!r||r.registration_mode!=='user_paid'||!['prepared','submitted','active'].includes(r.status))throw fail(409,'Prepare this registration first; submitted transactions are checked automatically.');
        const signed=verifySigned(r.unsigned_tx,req.body.signed_transaction,r.wallet,r.authority);
        if(r.signature){if(r.signature!==signed.signature)throw fail(409,'A different registration transaction is already recorded');return {r,broadcast:false};}
        const automation=await requireReady(c);
        if(automation.authority!==r.authority)throw fail(409,'SNS authority changed. Wait for this preparation to expire.');
        if(await c.getBlockHeight('finalized')>Number(r.last_height))throw fail(409,'This fee quote expired. Prepare the registration again.','SNS_PREPARATION_EXPIRED');
        // Commit the exact signed bytes before any network call; uncertain sends can only be reconciled.
        await db.query("UPDATE sns_registrations SET status='submitted',signed_tx=?,signature=?,error_code=NULL WHERE entity_type=? AND entity_id=?",[signed.bytes.toString('base64'),signed.signature,a.type,a.record.id]);
        await audit(db,req,'sns.submitted',a.kind,a.record.id,{signature:signed.signature,wallet:r.wallet});
        return {r:{...r,status:'submitted',signature:signed.signature,signed_tx:signed.bytes.toString('base64')},bytes:signed.bytes,broadcast:true};
      });
      if(saved.broadcast)try{await c.sendRawTransaction(saved.bytes,{skipPreflight:false,maxRetries:2});}catch{/* Durable signature is reconciled even when the RPC response is lost. */}
      return {success:true,status:saved.r.status,signature:saved.r.signature,registration:snsRegistrationView(saved.r),message:saved.r.status==='active'?'Registration active.':'Registration is being confirmed automatically. The same payment will not be created twice.'};
    },
    async check(req){const a=await account(req,dbpool),r=await read(dbpool,a.type,a.record.id);if(!r)throw fail(409,'Create a registration first');return reconcile(r);},
    async admin(req){requireSNSRoot(req);const [rows]=await dbpool.query('SELECT entity_type,entity_id,label,status,error_code FROM sns_registrations ORDER BY created_at DESC LIMIT 500');return {success:true,registrations:rows};},
    async automationCheck(req){
      requireSNSRoot(req);const c=connection(),automation=await ready(c);let r=await readSetup(dbpool);
      if(!r?.signature||r.status==='active')return {success:true,status:r?.status||(automation.ready?'active':'setup_required'),setup:setupView(r),automation};
      await mainnet(c);
      const s=(await c.getSignatureStatuses([r.signature],{searchTransactionHistory:true})).value[0];let status=r.status,code=r.error_code;
      if(s?.confirmationStatus==='finalized'){
        const tx=await c.getTransaction(r.signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
        if(tx){
          if(!exactFinalizedTransaction(r,tx)){status='needs_attention';code='SNS_AUTHORITY_PROOF_MISMATCH';}
          else if(tx.meta&&(s.err||tx.meta.err!==null)){
            if(!s.err||!tx.meta.err){status='needs_attention';code='SNS_AUTHORITY_PROOF_MISMATCH';}
            else if(await c.getBlockHeight('finalized')>Number(r.last_height)){
              const retry=!automation.ready&&automation.current_owner===SNS_AUTHORITY&&await readParentPayment(c)===r.payment_address;
              status=retry?'retryable':'needs_attention';code='SNS_AUTHORITY_TRANSACTION_FAILED';
            }
          }else if(tx.meta){
            try{await verifyAuthorityState(c,r.authority,r.payment_address,setupRecords(r));status='active';code=null;}
            catch(e){if(e.status!==409||!String(e.code||'').startsWith('SNS_'))throw e;status='needs_attention';code='SNS_AUTHORITY_STATE_MISMATCH';}
          }
        }
      }else if(!s&&await c.getBlockHeight('finalized')>Number(r.last_height)&&!await c.getTransaction(r.signature,{commitment:'finalized',maxSupportedTransactionVersion:0})){
        if(!automation.ready&&automation.current_owner===SNS_AUTHORITY&&await readParentPayment(c)===r.payment_address){status='retryable';code='SNS_AUTHORITY_TRANSACTION_EXPIRED';}
        else{status='needs_attention';code='SNS_AUTHORITY_STATE_MISMATCH';}
      }
      if(status!==r.status||code!==r.error_code)await transaction(dbpool,async db=>{
        const fresh=await readSetup(db,true);
        if(!fresh||fresh.signature!==r.signature||fresh.unsigned_tx!==r.unsigned_tx||fresh.status==='active')return;
        await db.query('UPDATE sns_authority_setup SET status=?,error_code=? WHERE id=1 AND signature=?',[status,code,r.signature]);
        if(status==='active')await audit(db,req,'sns.automation_activated','SNSAuthority','opentill',{authority:r.authority,payment_address:r.payment_address,signature:r.signature});
      });
      r=await readSetup(dbpool);return {success:true,status:r.status,setup:setupView(r),automation:await ready(c)};
    },
    async automationStatus(req){return service.automationCheck(req);},
    async automationPrepare(req){
      requireSNSRoot(req);const c=connection(),automation=await ready(c);
      if(automation.ready)return {success:true,status:'active',setup:setupView(await readSetup(dbpool)),automation};
      return transaction(dbpool,async db=>{
        const old=await readSetup(db,true),height=await c.getBlockHeight('finalized');
        if(old&&['submitted','needs_attention','active'].includes(old.status))throw fail(409,'The saved authority transaction must be checked before another can be prepared.');
        if(old?.status==='prepared'&&height<=Number(old.last_height)){
          setupRecords(old);
          if(old.authority!==automation.authority)throw fail(409,'The previous authority preparation must expire first.');
          return {success:true,transaction:old.unsigned_tx,quote:parse(old.quote_json),last_valid_block_height:Number(old.last_height),setup:setupView(old),automation};
        }
        const result=await buildAuthority(c,{wallet:req.body?.wallet}),encoded=encode(result.tx);
        if(!Array.isArray(result.preserved_records))throw fail(409,'The parent profile record preservation snapshot is missing.','SNS_AUTHORITY_RECORDS_UNVERIFIED');
        const recordsJSON=JSON.stringify(result.preserved_records);
        if(old?.signature)await db.query('INSERT IGNORE INTO sns_authority_history(signature,authority,unsigned_tx,signed_tx,payment_address,last_height,outcome,records_json) VALUES(?,?,?,?,?,?,?,?)',[old.signature,old.authority,old.unsigned_tx,old.signed_tx,old.payment_address,Number(old.last_height),old.error_code||old.status,old.records_json||null]);
        await db.query("INSERT INTO sns_authority_setup(id,authority,status,unsigned_tx,last_height,quote_json,payment_address,parent_record_address,requested_by,records_json) VALUES(1,?,'prepared',?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE authority=VALUES(authority),status='prepared',unsigned_tx=VALUES(unsigned_tx),last_height=VALUES(last_height),quote_json=VALUES(quote_json),payment_address=VALUES(payment_address),parent_record_address=VALUES(parent_record_address),requested_by=VALUES(requested_by),records_json=VALUES(records_json),signature=NULL,signed_tx=NULL,error_code=NULL",[result.authority,encoded,result.lastValidBlockHeight,JSON.stringify(result.fee_quote),result.payment_address,result.parent_record_address,req.user.id,recordsJSON]);
        const saved={authority:result.authority,status:'prepared',unsigned_tx:encoded,last_height:result.lastValidBlockHeight,payment_address:result.payment_address,parent_record_address:result.parent_record_address,records_json:recordsJSON};
        await audit(db,req,'sns.automation_prepared','SNSAuthority','opentill',{authority:result.authority,payment_address:result.payment_address,preserved_records:result.preserved_records.map(recordLabel),total_lamports:result.fee_quote.total_lamports});
        return {success:true,transaction:encoded,quote:result.fee_quote,last_valid_block_height:result.lastValidBlockHeight,setup:setupView(saved),automation};
      });
    },
    async automationSubmit(req){
      requireSNSRoot(req);const c=connection();
      const saved=await transaction(dbpool,async db=>{
        const r=await readSetup(db,true);
        if(!r||!['prepared','submitted','active'].includes(r.status))throw fail(409,'Prepare the authority transfer first.');
        const records=setupRecords(r),signed=verifyAuthoritySigned(r.unsigned_tx,req.body?.signed_transaction,r.authority,records);
        if(r.signature){if(r.signature!==signed.signature)throw fail(409,'Another authority transaction is already recorded');return {r,broadcast:false};}
        await mainnet(c);
        if(await c.getBlockHeight('finalized')>Number(r.last_height))throw fail(409,'The authority fee quote expired. Prepare it again.','SNS_PREPARATION_EXPIRED');
        const automation=await ready(c);
        if(automation.authority!==r.authority||automation.ready)throw fail(409,'The parent authority state changed. Check its status first.');
        if(await readParentPayment(c)!==r.payment_address)throw fail(409,'The parent payment address changed. Let this preparation expire before preparing again.','SNS_PARENT_PAYMENT_CHANGED');
        await verifyParentRecords(c,records);
        await db.query("UPDATE sns_authority_setup SET status='submitted',signature=?,signed_tx=?,error_code=NULL WHERE id=1",[signed.signature,signed.bytes.toString('base64')]);
        await audit(db,req,'sns.automation_submitted','SNSAuthority','opentill',{authority:r.authority,payment_address:r.payment_address,signature:signed.signature});
        return {r:{...r,status:'submitted',signature:signed.signature},bytes:signed.bytes,broadcast:true};
      });
      if(saved.broadcast)try{await c.sendRawTransaction(saved.bytes,{skipPreflight:false,maxRetries:2});}catch{/* Confirmation uses the stored transaction; never replace an uncertain send. */}
      return {success:true,status:saved.r.status,setup:setupView(saved.r),automation:await ready(c)};
    },
    async reconcilePending(){
      const [rows]=await dbpool.query("SELECT * FROM sns_registrations WHERE status='submitted' AND signature IS NOT NULL ORDER BY last_checked_at,created_at LIMIT 10");
      for(const r of rows)try{await reconcile(r);}catch{/* Retry transport outages on the next pass without altering authorization. */}
      const setup=await readSetup(dbpool);
      if(setup?.status==='submitted')try{await service.automationCheck({user:{id:setup.requested_by,role:'root_admin'},body:{}});}catch{/* Authority setup also resumes after restarts. */}
      return {checked:rows.length};
    },
  };
  return service;
}

let started=false;
export function startSNSReconciliation(options={}){
  if(started)return()=>{};
  started=true;let busy=false;const service=createSNSService(options);
  const run=async()=>{if(busy)return;busy=true;try{await service.reconcilePending();}catch{/* A database or RPC outage cannot block application startup. */}finally{busy=false;}};
  const timer=setInterval(run,30000);timer.unref?.();void run();
  return()=>{clearInterval(timer);started=false;};
}
