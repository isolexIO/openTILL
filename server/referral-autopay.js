import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import {Keypair,PublicKey} from '@solana/web3.js';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {audit,fail,parse,route,throttle,transaction} from './workflow-store.js';
import {ambassadorVerification} from './ambassador-stripe-routes.js';
import {usdcVault} from './ambassador-usdc-chain.js';
import {assertNetworkPayable,freshNetworkActor} from './ambassador-network.js';
import {centsToDollars,dollarsToCents,feeLamports,validateAutopaySettings,referralPayoutEligible,reserveReferralBudget,transferResult} from './referral-autopay-policy.js';
import {encryptReferralSigner,referralSigner,referralChainContext,budgetTransaction,validateBudgetSignature,sourceAccount,verifyAutopayInventory,buildReferralPayment} from './referral-autopay-chain.js';

const router=Router(),prefix='/api/referral-autopay';
const roots=new Set(['root_admin','super_admin']);
const workerRequest={user:null,ip:null};
const lockUSDC=db=>db.query('SELECT id FROM ambassador_usdc_config WHERE id=1 FOR UPDATE');
async function config(db=pool,lock=false){const [[row]]=await db.query('SELECT * FROM referral_autopay_config WHERE id=1'+(lock?' FOR UPDATE':''));return row;}
export async function initializeReferralAutopay() {
  await pool.query(`CREATE TABLE IF NOT EXISTS referral_autopay_config (
    id INT PRIMARY KEY,enabled BOOLEAN NOT NULL DEFAULT FALSE,daily_cap_cents BIGINT NOT NULL DEFAULT 0,batch_limit INT NOT NULL DEFAULT 10,
    delegate_address VARCHAR(50) NULL,delegate_cipher TEXT NULL,vault_binding VARCHAR(50) NULL,source_binding VARCHAR(50) NULL,
    authorized_remaining_cents BIGINT NOT NULL DEFAULT 0,authorization_id CHAR(36) NULL,pending_authorization_id CHAR(36) NULL,
    last_error VARCHAR(240) NULL,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query('INSERT IGNORE INTO referral_autopay_config(id) VALUES(1)');
  await pool.query(`CREATE TABLE IF NOT EXISTS referral_autopay_authorizations (
    id CHAR(36) PRIMARY KEY,vault_address VARCHAR(50) NOT NULL,source_address VARCHAR(50) NOT NULL,delegate_address VARCHAR(50) NOT NULL,
    budget_cents BIGINT NOT NULL,fee_lamports BIGINT NOT NULL,transaction_data TEXT NOT NULL,last_height BIGINT NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'prepared',signature VARCHAR(100) UNIQUE NULL,signed_transaction TEXT NULL,
    created_by CHAR(36) NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS referral_autopay_attempts (
    payout_id CHAR(36) PRIMARY KEY,award_id CHAR(36) NOT NULL UNIQUE,authorization_id CHAR(36) NOT NULL,
    wallet VARCHAR(50) NOT NULL,vault VARCHAR(50) NOT NULL,source VARCHAR(50) NOT NULL,delegate VARCHAR(50) NOT NULL,
    amount_cents BIGINT NOT NULL,reserved_day CHAR(10) NOT NULL,status VARCHAR(30) NOT NULL DEFAULT 'submitted',
    signature VARCHAR(100) NOT NULL UNIQUE,signed_transaction TEXT NULL,last_height BIGINT NOT NULL,error VARCHAR(240) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,INDEX(reserved_day),INDEX(status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await pool.query(`CREATE TABLE IF NOT EXISTS referral_autopay_checks (
    award_id CHAR(36) PRIMARY KEY,last_checked_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),reason VARCHAR(240) NULL,INDEX(last_checked_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
async function requireRoot(req,res,next) {
  try{
    const profile=parse(req.user?.profile);
    if(!roots.has(req.user?.role)||req.actor||req.merchantPreview||req.merchantContext||req.demoSession||req.user?.demo_session||req.user?.is_impersonating||profile.is_demo||profile.demo_session_id)throw fail(403,'Use a non-preview Super Admin account to manage referral autopay');
    const [[u]]=await pool.query('SELECT id,role,status,profile FROM users WHERE id=?',[req.user.id]);
    if(!u||u.status!=='active'||u.role!==req.user.role||parse(u.profile).is_demo||parse(u.profile).demo_session_id)throw fail(403,'An active Super Admin account is required');
    next();
  }catch(e){res.status(e.status||403).json({success:false,error:e.status?e.message:'Super Admin permission required'});}
}
router.use(prefix,requireAuth,requireRoot,throttle(30));
router.get(prefix+'/admin',route(async()=>{
  const c=await config(),context=await usdcVault().catch(()=>null);
  const [authorizations]=await pool.query('SELECT id,budget_cents,fee_lamports,status,signature,created_at FROM referral_autopay_authorizations ORDER BY created_at DESC LIMIT 30');
  const [attempts]=await pool.query('SELECT payout_id,award_id,wallet,amount_cents,status,signature,error,created_at FROM referral_autopay_attempts ORDER BY created_at DESC LIMIT 100');
  const [holds]=await pool.query("SELECT c.award_id,a.payout_id,a.parent_id,c.reason,c.last_checked_at FROM referral_autopay_checks c JOIN ambassador_network_awards a ON a.id=c.award_id WHERE a.status='queued' AND c.reason IS NOT NULL ORDER BY c.last_checked_at DESC LIMIT 100");
  return {success:true,config:{enabled:!!c.enabled,daily_cap_usdc:centsToDollars(c.daily_cap_cents),batch_limit:c.batch_limit,
    authorized_remaining_usdc:centsToDollars(c.authorized_remaining_cents),vault:context?.vault||c.vault_binding,source:context?.source||c.source_binding,
    delegate:c.delegate_address,authorization_id:c.authorization_id,pending_authorization_id:c.pending_authorization_id,last_error:c.last_error},
    authorizations:authorizations.map(a=>({...a,budget_usdc:centsToDollars(a.budget_cents),fee_sol:String(Number(a.fee_lamports)/1e9)})),
    attempts:attempts.map(a=>({...a,amount_usdc:centsToDollars(a.amount_cents)})),holds};
}));
router.put(prefix+'/admin',route(async req=>{
  const settings=validateAutopaySettings(req.body);
  return transaction(pool,async db=>{
    await freshNetworkActor(db,req,true);
    await lockUSDC(db);const c=await config(db,true);
    if(settings.enabled){
      if(c.pending_authorization_id)throw fail(409,'Resolve the pending budget authorization first');
      if(!c.authorization_id||!c.delegate_address||BigInt(c.authorized_remaining_cents||0)<=0n)throw fail(409,'Authorize a funded USDC budget with the central vault wallet first');
      const context=await referralChainContext();referralSigner(c);const token=await verifyAutopayInventory(c,context);
      if(token.amount<=0n||await context.rpc.getBalance(new PublicKey(c.delegate_address),'finalized')<10000000)throw fail(409,'Fund USDC and at least 0.01 SOL for referral payout fees first');
    }
    await db.query('UPDATE referral_autopay_config SET enabled=?,daily_cap_cents=?,batch_limit=?,last_error=NULL WHERE id=1',[settings.enabled?1:0,settings.dailyCap,settings.batchLimit]);
    await audit(db,req,'referral.autopay.settings','ReferralAutopay','1',{enabled:settings.enabled,daily_cap_cents:settings.dailyCap,batch_limit:settings.batchLimit});
    return {success:true};
  });
}));
router.post(prefix+'/authorize',route(async req=>{
  const budget=dollarsToCents(req.body?.budget_usdc),fees=feeLamports(req.body?.fee_sol),context=await referralChainContext();
  if(req.body?.wallet!==context.vault)throw fail(403,'Connect the configured central vault wallet to authorize referral autopay');
  return transaction(pool,async db=>{
    await freshNetworkActor(db,req,true);
    await lockUSDC(db);let c=await config(db,true);
    if(c.pending_authorization_id)throw fail(409,'Reconcile the existing budget authorization before preparing another');
    const [[unresolved]]=await db.query("SELECT payout_id FROM ambassador_usdc_transfers WHERE source=? AND status IN ('prepared','submitted','needs_review') LIMIT 1",[context.source]);
    if(unresolved)throw fail(409,'Reconcile outstanding USDC payments before changing the allowance');
    if(!c.delegate_address){const key=Keypair.generate();c={...c,delegate_address:key.publicKey.toBase58(),delegate_cipher:encryptReferralSigner(key.secretKey)};await db.query('UPDATE referral_autopay_config SET delegate_address=?,delegate_cipher=? WHERE id=1',[c.delegate_address,c.delegate_cipher]);}
    const token=await sourceAccount(context);
    if(token.delegate&&!token.delegate.equals(new PublicKey(c.delegate_address))&&token.delegatedAmount>0n)throw fail(409,'The vault USDC account has another active delegate. Revoke that allowance in the owner wallet before authorizing referral autopay');
    if(token.amount<BigInt(budget)*10000n)throw fail(409,'The referral budget must fit within the vault USDC balance');
    const id=randomUUID(),block=await context.rpc.getLatestBlockhash('finalized');
    const built=budgetTransaction({id,...context,delegate:c.delegate_address,budgetCents:budget,feeAllocation:fees,blockhash:block.blockhash});
    const encoded=built.tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
    await db.query('INSERT INTO referral_autopay_authorizations(id,vault_address,source_address,delegate_address,budget_cents,fee_lamports,transaction_data,last_height,created_by) VALUES(?,?,?,?,?,?,?,?,?)',[id,context.vault,context.source,c.delegate_address,budget,fees,encoded,block.lastValidBlockHeight,req.user.id]);
    await db.query('UPDATE referral_autopay_config SET enabled=FALSE,pending_authorization_id=? WHERE id=1',[id]);
    await audit(db,req,'referral.autopay.authorization_prepared','ReferralAutopay',id,{vault:context.vault,budget_cents:budget,fee_lamports:fees,delegate:c.delegate_address});
    return {success:true,id,transaction:encoded,policy:built.policy,budget_usdc:centsToDollars(budget),fee_sol:String(fees/1e9),vault:context.vault,last_valid_block_height:block.lastValidBlockHeight};
  });
}));
router.post(prefix+'/authorize/submit',route(async req=>{
  const context=await referralChainContext();
  const saved=await transaction(pool,async db=>{
    await freshNetworkActor(db,req,true);
    await lockUSDC(db);const c=await config(db,true),[[a]]=await db.query('SELECT * FROM referral_autopay_authorizations WHERE id=? FOR UPDATE',[String(req.body?.id||'')]);
    if(!a||c.pending_authorization_id!==a.id||!['prepared','submitted'].includes(a.status))throw fail(409,'Prepare a current referral authorization');
    if(a.vault_address!==context.vault||a.source_address!==context.source||a.delegate_address!==c.delegate_address)throw fail(409,'The vault or payout delegate changed');
    const signed=await validateBudgetSignature(req.body.signed_transaction,a,context.rpc);
    if(a.signature&&a.signature!==signed.signature)throw fail(409,'This authorization already has a different signed transaction');
    if(!a.signature&&await context.rpc.getBlockHeight('finalized')>Number(a.last_height))throw fail(409,'This authorization expired. Reconcile it and prepare another');
    await db.query("UPDATE referral_autopay_authorizations SET status='submitted',signature=?,signed_transaction=? WHERE id=?",[signed.signature,signed.signed_transaction,a.id]);
    await audit(db,req,'referral.autopay.authorization_signed','ReferralAutopay',a.id,{signature:signed.signature});return {...signed,id:a.id};
  });
  await context.rpc.sendRawTransaction(Buffer.from(saved.signed_transaction,'base64'),{skipPreflight:false,maxRetries:0}).catch(()=>{});
  return {success:true,...await reconcileReferralAuthorization(saved.id),signature:saved.signature};
}));
router.get(prefix+'/authorize/:id',route(async req=>({success:true,...await reconcileReferralAuthorization(req.params.id)})));
export async function reconcileReferralAuthorization(id) {
  const context=await referralChainContext();
  return transaction(pool,async db=>{
    await lockUSDC(db);const c=await config(db,true),[[a]]=await db.query('SELECT * FROM referral_autopay_authorizations WHERE id=? FOR UPDATE',[id]);
    if(!a)throw fail(404,'Referral authorization not found');
    if(!['prepared','submitted'].includes(a.status))return {status:a.status,signature:a.signature};
    let state=a.status;
    const block=await context.rpc.getBlockHeight('finalized');
    const s=a.signature?(await context.rpc.getSignatureStatuses([a.signature],{searchTransactionHistory:true})).value[0]:null;
    if(s?.err)state='failed';
    else if(s?.confirmationStatus==='finalized'){
      if(c.pending_authorization_id!==a.id||context.vault!==a.vault_address||context.source!==a.source_address||c.delegate_address!==a.delegate_address)state='needs_review';
      else{
        const token=await sourceAccount(context);
        if(!token.delegate?.equals(new PublicKey(a.delegate_address))||token.delegatedAmount!==BigInt(a.budget_cents)*10000n)state='needs_review';
        else{
          state='applied';await db.query('UPDATE referral_autopay_config SET enabled=FALSE,vault_binding=?,source_binding=?,authorized_remaining_cents=?,authorization_id=?,pending_authorization_id=NULL,last_error=NULL WHERE id=1',[a.vault_address,a.source_address,a.budget_cents,a.id]);
        }
      }
    }else if(!s&&block>Number(a.last_height))state=a.signature?'needs_review':'expired';
    if(['failed','expired'].includes(state)&&c.pending_authorization_id===a.id)await db.query('UPDATE referral_autopay_config SET enabled=FALSE,pending_authorization_id=NULL WHERE id=1');
    if(state!==a.status){await db.query('UPDATE referral_autopay_authorizations SET status=?,signed_transaction=NULL WHERE id=?',[state,id]);await audit(db,workerRequest,'referral.autopay.authorization_reconciled','ReferralAutopay',id,{status:state,signature:a.signature});}
    if(state==='submitted'&&a.signed_transaction&&block<=Number(a.last_height))await context.rpc.sendRawTransaction(Buffer.from(a.signed_transaction,'base64'),{skipPreflight:false,maxRetries:0}).catch(()=>{});
    return {status:state,signature:a.signature};
  });
}

async function activeAmbassador(db,id) {
  const [[row]]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='Ambassador' AND id=? FOR UPDATE",[id]);
  const record=parse(row?.record_json);
  if(!row||record.is_demo||record.demo_session_id||record.is_deleted||!['active','approved'].includes(String(record.status||'').toLowerCase()))return null;
  const [users]=record.user_id
    ?await db.query('SELECT id,status,role,profile FROM users WHERE id=? FOR UPDATE',[record.user_id])
    :await db.query("SELECT id,status,role,profile FROM users WHERE JSON_UNQUOTE(JSON_EXTRACT(profile,'$.ambassador_id'))=? OR JSON_UNQUOTE(JSON_EXTRACT(profile,'$.dealer_id'))=? FOR UPDATE",[id,record.legacy_dealer_id||id]);
  if(users.length!==1||users[0].status!=='active'||!['ambassador','dealer_admin'].includes(users[0].role)||parse(users[0].profile).is_demo||parse(users[0].profile).demo_session_id)return null;
  return {record,user:users[0]};
}
async function eligibleAward(db,awardId,identity,attempt=null,assertPayable=assertNetworkPayable) {
  const [[award]]=await db.query('SELECT * FROM ambassador_network_awards WHERE id=? FOR UPDATE',[awardId]);if(!award)return null;
  const [[payout]]=await db.query('SELECT * FROM ambassador_usd_payouts WHERE id=? FOR UPDATE',[award.payout_id]);
  const [[source]]=await db.query('SELECT * FROM ambassador_usd_payouts WHERE id=? FOR UPDATE',[award.source_payout_id]);
  const [[terms]]=await db.query('SELECT * FROM ambassador_network_terms WHERE ambassador_id=? FOR UPDATE',[award.parent_id]);
  const [[wallet]]=await db.query('SELECT wallet FROM ambassador_usdc_wallets WHERE ambassador_id=? FOR UPDATE',[award.parent_id]);
  const parent=await activeAmbassador(db,award.parent_id),child=await activeAmbassador(db,award.child_id);
  if(!referralPayoutEligible({award,payout,source,terms,wallet:wallet?.wallet,identity,parentActive:!!parent,childActive:!!child,attempt}))return null;
  await assertPayable(db,payout);
  if(parent.user.id===child.user.id||award.parent_id===award.child_id)return null;
  const [[ref]]=await db.query("SELECT user_id FROM signup_referrals WHERE account_type='ambassador' AND account_id=? AND referrer_type='Ambassador' AND referrer_id=? FOR UPDATE",[award.child_id,award.parent_id]);
  if(!ref||ref.user_id!==child.user.id)return null;
  const [[shared]]=await db.query('SELECT a.wallet_address FROM user_wallets a JOIN user_wallets b ON BINARY a.wallet_address=BINARY b.wallet_address WHERE a.user_id=? AND b.user_id=? LIMIT 1',[parent.user.id,child.user.id]);
  const [[childPayout]]=await db.query('SELECT wallet FROM ambassador_usdc_wallets WHERE ambassador_id=?',[award.child_id]);
  const [[sharedPayout]]=await db.query('SELECT wallet_address FROM user_wallets WHERE user_id=? AND BINARY wallet_address=BINARY ? LIMIT 1',[child.user.id,wallet.wallet]);
  if(shared||sharedPayout||childPayout?.wallet===wallet.wallet)return null;
  return {award,payout,source,terms,wallet:wallet.wallet};
}
async function updateAttempt(db,a,state,error=null) {
  await db.query('UPDATE referral_autopay_attempts SET status=?,error=?,signed_transaction=IF(? IN (\'paid\',\'needs_review\'),NULL,signed_transaction) WHERE payout_id=? AND status<>\'paid\'',[state,error,state,a.payout_id]);
  await db.query('UPDATE ambassador_usdc_transfers SET status=? WHERE payout_id=? AND status<>\'paid\'',[state,a.payout_id]);
  await db.query('UPDATE ambassador_usd_payouts SET status=? WHERE id=? AND status<>\'usdc_paid\'',['usdc_'+state,a.payout_id]);
  await db.query('UPDATE ambassador_network_awards SET status=? WHERE id=? AND status<>\'paid\'',[state,a.award_id]);
}
async function reconcileAttempt(db,a,context,verification=ambassadorVerification,assertPayable=assertNetworkPayable) {
  const s=(await context.rpc.getSignatureStatuses([a.signature],{searchTransactionHistory:true})).value[0];
  const block=await context.rpc.getBlockHeight('finalized'),state=transferResult(s,block,a.last_height);
  if(state!=='submitted'){
    await db.beginTransaction();try{await lockUSDC(db);await updateAttempt(db,a,state,state==='needs_review'?'Transaction failed or expiry could not establish payment; reconcile before any replacement':null);await audit(db,workerRequest,'referral.autopay.reconciled','AmbassadorPayout',a.payout_id,{state,signature:a.signature});await db.commit();}catch(e){await db.rollback();throw e;}
    return state;
  }
  // Reconcile regardless of pause, but do not rebroadcast until all current
  // authorization, ownership and identity gates are checked again.
  const [[award]]=await db.query('SELECT parent_id,child_id FROM ambassador_network_awards WHERE id=?',[a.award_id]);
  if(!award)return state;const v=await verification(award.parent_id);
  await db.beginTransaction();try{
    await lockUSDC(db);const c=await config(db,true);
    if(!c.enabled){await db.commit();return state;}
    const eligible=await eligibleAward(db,a.award_id,v.identity_verified,a,assertPayable);
    if(!eligible||context.vault!==a.vault||context.source!==a.source||c.delegate_address!==a.delegate){
      await db.query('UPDATE referral_autopay_config SET enabled=FALSE,last_error=? WHERE id=1',['A pending referral payment changed eligibility, wallet, identity or vault; reconcile it before resuming']);await db.commit();return state;
    }
    if(a.signed_transaction&&block<=Number(a.last_height))await context.rpc.sendRawTransaction(Buffer.from(a.signed_transaction,'base64'),{skipPreflight:false,maxRetries:0}).catch(()=>{});
    await db.commit();
  }catch(e){await db.rollback();throw e;}
  return state;
}
export async function processReferralAutopay({database=pool,chainContext=referralChainContext,verification=ambassadorVerification,buildPayment=buildReferralPayment,reconcileAuthorization=reconcileReferralAuthorization,assertPayable=assertNetworkPayable}={}) {
  let db,locked=false;const summary={processed:0,paid:0,skipped:0},deadline=Date.now()+45000;
  try{
    db=await database.getConnection();const [[lock]]=await db.query("SELECT GET_LOCK('opentill-referral-autopay-v1',0) AS acquired");locked=!!lock.acquired;if(!locked)return {...summary,busy:true};
    const [authorizations]=await db.query("SELECT id FROM referral_autopay_authorizations WHERE status IN ('prepared','submitted') ORDER BY created_at LIMIT 5");
    for(const a of authorizations)await reconcileAuthorization(a.id).catch(()=>{});
    let c=await config(db);const [pending]=await db.query("SELECT * FROM referral_autopay_attempts WHERE status='submitted' ORDER BY created_at LIMIT 100");
    if(!c.enabled&&!pending.length)return summary;
    const context=await chainContext();
    for(const a of pending){if(Date.now()>deadline)break;try{if(await reconcileAttempt(db,a,context,verification,assertPayable)==='paid')summary.paid++;}catch(e){summary.skipped++;if(e.status===409||e.status===503)await db.query('UPDATE referral_autopay_config SET enabled=FALSE,last_error=? WHERE id=1',[String(e.message).slice(0,240)]);}}
    c=await config(db);if(!c.enabled||c.pending_authorization_id)return summary;
    const batchLimit=Math.min(Number(c.batch_limit)||10,25),scanLimit=Math.max(50,batchLimit*5),identityCache=new Map();
    const [candidates]=await db.query("SELECT a.id,a.parent_id FROM ambassador_network_awards a JOIN ambassador_network_terms t ON t.ambassador_id=a.parent_id JOIN ambassador_usd_payouts p ON p.id=a.payout_id JOIN ambassador_usd_payouts s ON s.id=a.source_payout_id LEFT JOIN referral_autopay_checks c ON c.award_id=a.id WHERE a.status='queued' AND p.status='reviewed' AND s.status IN ('usdc_paid','transferred') AND t.enabled=TRUE AND t.autopay_enabled=TRUE ORDER BY c.last_checked_at,a.created_at,a.id LIMIT ?",[scanLimit]);
    for(const candidate of candidates){
      if(summary.processed>=batchLimit||Date.now()>deadline)break;
      try{
        await db.query('INSERT INTO referral_autopay_checks(award_id) VALUES(?) ON DUPLICATE KEY UPDATE last_checked_at=CURRENT_TIMESTAMP(6),reason=NULL',[candidate.id]);
        if(!identityCache.has(candidate.parent_id))identityCache.set(candidate.parent_id,await verification(candidate.parent_id));
        const identity=identityCache.get(candidate.parent_id);
        if(!identity.identity_verified){await db.query('UPDATE referral_autopay_checks SET reason=? WHERE award_id=?',['Stripe Identity verification is not complete',candidate.id]);summary.skipped++;continue;}
        await db.beginTransaction();await lockUSDC(db);c=await config(db,true);
        let eligible;
        try{eligible=await eligibleAward(db,candidate.id,identity.identity_verified,null,assertPayable);}catch(e){if(e.status!==409)throw e;await db.rollback();await db.query('UPDATE referral_autopay_checks SET reason=? WHERE award_id=?',[String(e.message).slice(0,240),candidate.id]);summary.skipped++;continue;}
        if(!eligible||!c.enabled||c.pending_authorization_id){await db.rollback();await db.query('UPDATE referral_autopay_checks SET reason=? WHERE award_id=?',['Waiting for active accounts, verified payout wallet, eligible paid source earnings and enabled terms',candidate.id]);summary.skipped++;continue;}
        const [[existing]]=await db.query('SELECT payout_id FROM referral_autopay_attempts WHERE payout_id=?',[eligible.payout.id]);
        if(existing){await db.rollback();summary.skipped++;continue;}
        const day=new Date().toISOString().slice(0,10),[[spent]]=await db.query('SELECT COALESCE(SUM(amount_cents),0) AS cents FROM referral_autopay_attempts WHERE reserved_day=?',[day]);
        const amount=BigInt(eligible.payout.amount_cents),daily=BigInt(c.daily_cap_cents),remainingBudget=BigInt(c.authorized_remaining_cents);
        const budgetHold=amount>remainingBudget?'Authorize enough USDC budget for this payout':amount>daily?'This payout exceeds the configured daily cap':amount+BigInt(spent.cents)>daily?'Daily cap reached; the worker will retry after the UTC day resets':null;
        if(budgetHold){await db.rollback();await db.query('UPDATE referral_autopay_checks SET reason=? WHERE award_id=?',[budgetHold,candidate.id]);summary.skipped++;continue;}
        const remaining=reserveReferralBudget(c,eligible.payout.amount_cents,spent.cents);
        const [reservedRows]=await db.query("SELECT amount_units FROM ambassador_usdc_transfers WHERE source=? AND status IN ('prepared','submitted','needs_review')",[context.source]);
        const reserved=reservedRows.reduce((sum,r)=>sum+BigInt(r.amount_units),0n);
        const currentContext=await chainContext();
        const built=await buildPayment({payout:eligible.payout,wallet:eligible.wallet,config:c,context:currentContext,reserved});
        await db.query('INSERT INTO referral_autopay_attempts(payout_id,award_id,authorization_id,wallet,vault,source,delegate,amount_cents,reserved_day,signature,signed_transaction,last_height) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[eligible.payout.id,eligible.award.id,c.authorization_id,eligible.wallet,currentContext.vault,currentContext.source,c.delegate_address,eligible.payout.amount_cents,day,built.signature,built.signed_transaction,built.last_height]);
        await db.query("INSERT INTO ambassador_usdc_transfers(payout_id,wallet,vault,source,amount_units,unsigned_tx,last_height,signature,status) VALUES(?,?,?,?,?,?,?,?,'submitted')",[eligible.payout.id,eligible.wallet,currentContext.vault,currentContext.source,built.amount_units,built.unsigned_tx,built.last_height,built.signature]);
        await db.query("UPDATE ambassador_usd_payouts SET status='usdc_submitted',destination=?,transfer_id=?,attempted_at=CURRENT_TIMESTAMP WHERE id=?",[eligible.wallet,built.signature,eligible.payout.id]);
        await db.query("UPDATE ambassador_network_awards SET status='submitted' WHERE id=?",[eligible.award.id]);
        await db.query('UPDATE referral_autopay_config SET authorized_remaining_cents=?,last_error=NULL WHERE id=1',[remaining]);
        await audit(db,workerRequest,'referral.autopay.submitted','AmbassadorPayout',eligible.payout.id,{award_id:eligible.award.id,amount_cents:eligible.payout.amount_cents,wallet:eligible.wallet,signature:built.signature,authorization_id:c.authorization_id});
        await db.commit();
        // A crash or timeout after this point reuses these exact persisted bytes.
        const broadcastContext=await chainContext();
        if(broadcastContext.vault!==currentContext.vault||broadcastContext.source!==currentContext.source){await db.query('UPDATE referral_autopay_config SET enabled=FALSE,last_error=? WHERE id=1',['Vault changed while preparing a referral payment; reconcile it before resuming']);break;}
        await reconcileAttempt(db,{payout_id:eligible.payout.id,award_id:eligible.award.id,wallet:eligible.wallet,vault:currentContext.vault,source:currentContext.source,delegate:c.delegate_address,signature:built.signature,signed_transaction:built.signed_transaction,last_height:built.last_height},broadcastContext,verification,assertPayable);summary.processed++;
      }catch(e){await db.rollback().catch(()=>{});summary.skipped++;if(e.status===409||e.status===503){await db.query('UPDATE referral_autopay_config SET enabled=FALSE,last_error=? WHERE id=1',[String(e.message).slice(0,240)]);break;}throw e;}
    }
    return summary;
  }finally{
    if(db){if(locked)await db.query("SELECT RELEASE_LOCK('opentill-referral-autopay-v1')").catch(()=>{});db.release();}
  }
}
router.post(prefix+'/run',route(async()=>({success:true,...await processReferralAutopay()})));
export default router;
