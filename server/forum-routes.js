import {Router} from 'express';
import {randomUUID,createHmac} from 'node:crypto';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {audit,fail,get,parse,route,throttle,transaction} from './workflow-store.js';
import {displayDUC,contentHash,rewardRisk,validateForumSettings,formsRewardCycle} from './forum-policy.js';
import {forumVault,prepareForumPayment,validateSignedForumPayment,submitForumPayment,forumPaymentStatus,forumPaymentExpired} from './forum-payments.js';
const router=Router(),roots=new Set(['super_admin','root_admin']),prefix='/api/forum';
export async function initializeForum(){
 await pool.query(`CREATE TABLE IF NOT EXISTS forum_settings (id TINYINT PRIMARY KEY,enabled BOOLEAN NOT NULL DEFAULT FALSE,answer_reward BIGINT NOT NULL DEFAULT 0,result_reward BIGINT NOT NULL DEFAULT 0,daily_budget BIGINT NOT NULL DEFAULT 0,user_monthly_cap BIGINT NOT NULL DEFAULT 0,minimum_age_days INT NOT NULL DEFAULT 7,cooldown_hours INT NOT NULL DEFAULT 48,max_rewarded_answers INT NOT NULL DEFAULT 2,version INT NOT NULL DEFAULT 1) ENGINE=InnoDB`);
 await pool.query('INSERT IGNORE INTO forum_settings (id) VALUES (1)');
 await pool.query(`CREATE TABLE IF NOT EXISTS forum_topics (id CHAR(36) PRIMARY KEY,user_id CHAR(36) NOT NULL,alias VARCHAR(100) NOT NULL,affiliation VARCHAR(120) NULL,merchant_id VARCHAR(100) NULL,title VARCHAR(160) NOT NULL,body TEXT NOT NULL,content_hash CHAR(64) UNIQUE NOT NULL,network_hash CHAR(64) NOT NULL,status VARCHAR(20) NOT NULL DEFAULT 'open',accepted_answer_id CHAR(36) NULL,result_evidence TEXT NULL,answer_reward BIGINT NOT NULL DEFAULT 0,result_reward BIGINT NOT NULL DEFAULT 0,max_rewarded_answers INT NOT NULL DEFAULT 2,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,INDEX(user_id,created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 await pool.query(`CREATE TABLE IF NOT EXISTS forum_answers (id CHAR(36) PRIMARY KEY,topic_id CHAR(36) NOT NULL,user_id CHAR(36) NOT NULL,alias VARCHAR(100) NOT NULL,affiliation VARCHAR(120) NULL,body TEXT NOT NULL,content_hash CHAR(64) NOT NULL,network_hash CHAR(64) NOT NULL,hidden BOOLEAN NOT NULL DEFAULT FALSE,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,content_hash),INDEX(topic_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 await pool.query(`CREATE TABLE IF NOT EXISTS forum_reports (topic_id CHAR(36) NOT NULL,user_id CHAR(36) NOT NULL,reason VARCHAR(1000) NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(topic_id,user_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
 await pool.query(`CREATE TABLE IF NOT EXISTS forum_awards (id CHAR(36) PRIMARY KEY,topic_id CHAR(36) NOT NULL,answer_id CHAR(36) NOT NULL,asker_id CHAR(36) NOT NULL,user_id CHAR(36) NOT NULL,kind VARCHAR(20) NOT NULL,amount_hundredths BIGINT NOT NULL,status VARCHAR(30) NOT NULL DEFAULT 'pending_review',wallet_address VARCHAR(64) NULL,review_note TEXT NULL,risk_snapshot CHAR(64) NULL,reviewed_by CHAR(36) NULL,reserved_at TIMESTAMP NULL,transaction_data TEXT NULL,last_valid_block_height BIGINT NULL,signature VARCHAR(100) UNIQUE NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,UNIQUE(answer_id,kind),UNIQUE(topic_id,user_id,kind),INDEX(user_id),INDEX(asker_id,user_id),INDEX(topic_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}
const text=(value,min,max,label)=>{if(typeof value!=='string'||value.trim().length<min||value.length>max)throw fail(400,label+' must contain '+min+'–'+max+' characters');return value.trim();};
function root(req){if(!roots.has(req.user?.role))throw fail(403,'Super Admin permission required');}
function noPreview(req,res,next){if(req.merchantPreview||req.merchantContext||req.demoSession)return res.status(403).json({error:'Demo and preview sessions cannot post or manage community rewards'});next();}
async function settings(db=pool,lock=false){const [[s]]=await db.query('SELECT * FROM forum_settings WHERE id=1'+(lock?' FOR UPDATE':''));return s;}
async function actor(req,db=pool){
 const [[u]]=await db.query('SELECT id,name,role,status,profile,created_at FROM users WHERE id=?',[req.user.id]);if(!u||u.status!=='active')throw fail(403,'Active account required');const p=parse(u.profile);
 if(p.is_demo||p.demo_session_id)throw fail(403,'Demo accounts cannot participate in reward programs');
 let merchant=null;if(['merchant_owner','merchant_admin','merchant_manager'].includes(u.role)){const id=p.merchant_id||p.merchantId||req.user.merchant_id;if(id){const m=await get(db,'Merchant',id);if(m&&!m.is_demo&&!m.demo_session_id&&!m.is_deleted&&m.status==='active')merchant=id;}}
 const affiliation=merchant?'merchant:'+merchant:(p.dealer_id||p.ambassador_id)?'ambassador:'+(p.ambassador_id||p.dealer_id):null;
 const alias=String(p.display_name||u.name||'Member').replace(/\S+@\S+/g,'Member').slice(0,100);
 return {...u,profile:p,alias,affiliation,merchant};
}
function network(req){const key=process.env.JWT_SECRET||process.env.SESSION_SECRET;if(!key)throw fail(503,'Forum abuse checks are not configured');return createHmac('sha256',key).update('forum-network:'+String(req.ip)).digest('hex');}
async function verifiedWallet(user,db=pool){const p=parse(user.profile),wallet=p.smpf_wallet_address||p.solana_wallet_address;if(!wallet)return null;const [[r]]=await db.query('SELECT wallet_address FROM user_wallets WHERE user_id=? AND BINARY wallet_address=BINARY ?',[user.id,wallet]);return r?.wallet_address||null;}
async function riskFor(award,db=pool){
 const [[topic]]=await db.query('SELECT * FROM forum_topics WHERE id=?',[award.topic_id]),[[answer]]=await db.query('SELECT * FROM forum_answers WHERE id=?',[award.answer_id]),[[helper]]=await db.query('SELECT id,profile,status,created_at FROM users WHERE id=?',[award.user_id]);
 if(!topic||topic.status==='hidden'||!answer||answer.hidden||!helper||helper.status!=='active')return {blocked:['Topic, answer or helper is unavailable'],flags:[]};
 const p=parse(helper.profile);if(p.is_demo||p.demo_session_id)return {blocked:['Demo accounts cannot earn rewards'],flags:[]};
 const s=await settings(db),wallet=await verifiedWallet(helper,db),[ownerWallets]=await db.query('SELECT wallet_address FROM user_wallets WHERE user_id=?',[topic.user_id]);
 const [edges]=await db.query("SELECT DISTINCT asker_id,user_id,topic_id FROM forum_awards WHERE status IN ('approved','prepared','submitted','paid','needs_review') AND reserved_at>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 30 DAY) AND topic_id<>?",[topic.id]);
 const pairCount=new Set(edges.filter(e=>e.asker_id===topic.user_id&&e.user_id===helper.id).map(e=>e.topic_id)).size;
 const reciprocal=edges.some(e=>e.asker_id===helper.id&&e.user_id===topic.user_id);
 const cycle=formsRewardCycle(edges,topic.user_id,helper.id);
 const [[reports]]=await db.query('SELECT COUNT(*) n FROM forum_reports WHERE topic_id=?',[topic.id]);
 const result=rewardRisk({asker:{id:topic.user_id,affiliation:topic.affiliation},helper:{id:helper.id,affiliation:answer.affiliation},wallet,askerWallets:ownerWallets.map(r=>r.wallet_address),ageDays:(Date.now()-new Date(helper.created_at).getTime())/86400000,minAge:s.minimum_age_days,pairCount,reciprocal,cycle,sharedNetwork:topic.network_hash===answer.network_hash,reports:Number(reports.n)});
 if(!topic.merchant_id)result.blocked.push('Rewarded questions must come from an active merchant account');
 else{const m=await get(db,'Merchant',topic.merchant_id);if(!m||m.status!=='active'||m.is_demo||m.is_deleted)result.blocked.push('Question merchant is no longer eligible');}
 const currentAffiliation=p.merchant_id||p.merchantId;if(currentAffiliation&&currentAffiliation===topic.merchant_id&&!result.blocked.some(x=>x.includes('organization')))result.blocked.push('Helper belongs to the question merchant');
 if(award.kind==='result'&&topic.accepted_answer_id!==answer.id)result.blocked.push('The question owner has not confirmed this answer worked');
 const [[asker]]=await db.query('SELECT status,created_at FROM users WHERE id=?',[topic.user_id]);
 if(!asker||asker.status!=='active'||(Date.now()-new Date(asker.created_at).getTime())/86400000<s.minimum_age_days)result.blocked.push('Question owner must be an established active account');
 return {...result,wallet,topic,answer,snapshot:contentHash(JSON.stringify({flags:result.flags,reports:Number(reports.n)}))};
}
async function reconcile(db=pool){const [rows]=await db.query("SELECT id,signature,last_valid_block_height FROM forum_awards WHERE status='submitted' ORDER BY updated_at LIMIT 20");for(const a of rows){try{const status=await forumPaymentStatus(a.signature,a.last_valid_block_height);if(status!=='submitted')await db.query('UPDATE forum_awards SET status=?,transaction_data=NULL WHERE id=? AND status=\'submitted\'',[status,a.id]);}catch{/* Keep an uncertain transfer reserved. */}}}
router.get(prefix+'/topics',route(async req=>{
 const page=Math.max(0,Math.min(10000,Number.parseInt(req.query.page||'0',10)||0));
 const s=await settings(),[topics]=await pool.query("SELECT id,alias,title,status,accepted_answer_id,created_at,answer_reward,result_reward,(SELECT COUNT(*) FROM forum_answers a WHERE a.topic_id=forum_topics.id AND a.hidden=0) answer_count FROM forum_topics WHERE status<>'hidden' ORDER BY created_at DESC LIMIT 101 OFFSET ?",[page*100]);return {success:true,topics:topics.slice(0,100),page,has_more:topics.length>100,rewards:{enabled:!!s.enabled,answer_reward:displayDUC(s.answer_reward),result_reward:displayDUC(s.result_reward),cooldown_hours:s.cooldown_hours,minimum_age_days:s.minimum_age_days},signed_in:!!req.user};
}));
router.get(prefix+'/topic/:id',route(async req=>{
 const [[t]]=await pool.query("SELECT id,user_id,alias,title,body,status,accepted_answer_id,result_evidence,created_at FROM forum_topics WHERE id=? AND status<>'hidden'",[req.params.id]);if(!t)throw fail(404,'Topic not found');
 const [answers]=await pool.query('SELECT id,user_id,alias,body,created_at FROM forum_answers WHERE topic_id=? AND hidden=0 ORDER BY created_at',[t.id]);
 return {success:true,topic:{...t,is_owner:t.user_id===req.user?.id,user_id:undefined},answers:answers.map(a=>({...a,is_owner:a.user_id===req.user?.id,user_id:undefined}))};
}));
router.use(prefix,requireAuth,noPreview,throttle(60));
router.post(prefix+'/topic',route(req=>transaction(pool,async db=>{
 const s=await settings(db,true),a=await actor(req,db),title=text(req.body.title,12,160,'Question title'),body=text(req.body.body,40,6000,'Question details');
 const [[count]]=await db.query('SELECT COUNT(*) n FROM forum_topics WHERE user_id=? AND created_at>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 DAY)',[a.id]);if(count.n>=3)throw fail(429,'Limit: three new questions per day');
 const id=randomUUID();try{await db.query('INSERT INTO forum_topics (id,user_id,alias,affiliation,merchant_id,title,body,content_hash,network_hash,answer_reward,result_reward,max_rewarded_answers) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',[id,a.id,a.alias,a.affiliation,a.merchant,title,body,contentHash(title+' '+body),network(req),s.enabled&&a.merchant?s.answer_reward:0,s.enabled&&a.merchant?s.result_reward:0,s.max_rewarded_answers]);}catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'This question is already posted. Use the existing topic');throw e;}
 await audit(db,req,'forum.topic.created','ForumTopic',id,{});return {success:true,id};
})));
router.post(prefix+'/answer',route(req=>transaction(pool,async db=>{
 await settings(db,true);const a=await actor(req,db),[[t]]=await db.query('SELECT * FROM forum_topics WHERE id=? FOR UPDATE',[req.body.topic_id]);if(!t||t.status!=='open')throw fail(409,'This question is closed or unavailable');
 const body=text(req.body.body,40,6000,'Answer');const [[count]]=await db.query('SELECT COUNT(*) n FROM forum_answers WHERE user_id=? AND created_at>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 1 DAY)',[a.id]);if(count.n>=10)throw fail(429,'Limit: ten answers per day');
 const id=randomUUID();try{await db.query('INSERT INTO forum_answers (id,topic_id,user_id,alias,affiliation,body,content_hash,network_hash) VALUES (?,?,?,?,?,?,?,?)',[id,t.id,a.id,a.alias,a.affiliation,body,contentHash(body),network(req)]);}catch(e){if(e.code==='ER_DUP_ENTRY')throw fail(409,'You have already posted this answer. Avoid duplicate replies');throw e;}
 if(Number(t.answer_reward)>0&&a.id!==t.user_id)await db.query('INSERT IGNORE INTO forum_awards (id,topic_id,answer_id,asker_id,user_id,kind,amount_hundredths) VALUES (?,?,?,?,?,?,?)',[randomUUID(),t.id,id,t.user_id,a.id,'answer',t.answer_reward]);
 await audit(db,req,'forum.answer.created','ForumAnswer',id,{});return {success:true,id};
})));
router.post(prefix+'/worked',route(req=>transaction(pool,async db=>{
 await settings(db,true);const a=await actor(req,db),[[t]]=await db.query('SELECT * FROM forum_topics WHERE id=? FOR UPDATE',[req.body.topic_id]);
 if(!t||t.user_id!==a.id)throw fail(403,'Only the question owner can confirm a result');if(t.status!=='open'||t.accepted_answer_id)throw fail(409,'A result has already been recorded or this topic is closed');
 const [[answer]]=await db.query('SELECT * FROM forum_answers WHERE id=? AND topic_id=? AND hidden=0',[req.body.answer_id,t.id]);if(!answer||answer.user_id===a.id)throw fail(400,'Choose another member’s answer');
 const evidence=text(req.body.evidence,40,3000,'What you tried and the result');
 await db.query("UPDATE forum_topics SET status='resolved',accepted_answer_id=?,result_evidence=? WHERE id=?",[answer.id,evidence,t.id]);
 if(Number(t.result_reward)>0)await db.query('INSERT INTO forum_awards (id,topic_id,answer_id,asker_id,user_id,kind,amount_hundredths) VALUES (?,?,?,?,?,?,?)',[randomUUID(),t.id,answer.id,t.user_id,answer.user_id,'result',t.result_reward]);
 await audit(db,req,'forum.result.confirmed','ForumTopic',t.id,{answer_id:answer.id});return {success:true,message:'Result recorded. Rewards remain subject to independent review and anti-abuse checks.'};
})));
router.post(prefix+'/report',route(async req=>{const a=await actor(req);const reason=text(req.body.reason,15,1000,'Report reason');const [[t]]=await pool.query('SELECT id FROM forum_topics WHERE id=?',[req.body.topic_id]);if(!t)throw fail(404,'Topic not found');await pool.query('INSERT INTO forum_reports (topic_id,user_id,reason) VALUES (?,?,?) ON DUPLICATE KEY UPDATE reason=VALUES(reason)',[t.id,a.id,reason]);return {success:true};}));
router.post(prefix+'/my-rewards',route(async req=>{await actor(req);await reconcile();const [awards]=await pool.query('SELECT id,topic_id,kind,amount_hundredths,status,signature,created_at FROM forum_awards WHERE user_id=? ORDER BY created_at DESC LIMIT 100',[req.user.id]);return {success:true,awards};}));
router.post(prefix+'/admin',route(async req=>{
 root(req);await reconcile();const s=await settings(),[awards]=await pool.query('SELECT id,topic_id,answer_id,asker_id,user_id,kind,amount_hundredths,status,review_note,wallet_address,signature,created_at,reserved_at FROM forum_awards ORDER BY created_at DESC LIMIT 100'),[reports]=await pool.query('SELECT topic_id,reason,created_at FROM forum_reports ORDER BY created_at DESC LIMIT 100');
 const rows=[];for(const a of awards){const r=await riskFor(a);rows.push({...a,blocked:r.blocked,flags:r.flags,title:r.topic?.title,answer:r.answer?.body,result_evidence:r.topic?.result_evidence,alias:r.answer?.alias});}
 const [topics]=await pool.query('SELECT id,title,status,alias,created_at FROM forum_topics ORDER BY created_at DESC LIMIT 100');
 return {success:true,settings:{...s,...Object.fromEntries(['answer_reward','result_reward','daily_budget','user_monthly_cap'].map(k=>[k,displayDUC(s[k])])),enabled:!!s.enabled},awards:rows,reports,topics,...await forumVault()};
}));
router.post(prefix+'/settings',route(req=>transaction(pool,async db=>{
 root(req);const old=await settings(db,true);if(Number(req.body.version)!==Number(old.version))throw fail(409,'Settings changed. Refresh before saving');let s;try{s=validateForumSettings(req.body);}catch(e){throw fail(400,e.message);}
 await db.query('UPDATE forum_settings SET enabled=?,answer_reward=?,result_reward=?,daily_budget=?,user_monthly_cap=?,minimum_age_days=?,cooldown_hours=?,max_rewarded_answers=?,version=version+1 WHERE id=1',[s.enabled,s.answer_reward,s.result_reward,s.daily_budget,s.user_monthly_cap,s.minimum_age_days,s.cooldown_hours,s.max_rewarded_answers]);await audit(db,req,'forum.settings.updated','ForumSettings','1',s);return {success:true};
})));
router.post(prefix+'/review',route(req=>transaction(pool,async db=>{
 root(req);const s=await settings(db,true),[[a]]=await db.query('SELECT * FROM forum_awards WHERE id=? FOR UPDATE',[req.body.id]);if(!a||!['pending_review','held','approved'].includes(a.status)||(a.status==='approved'&&req.body.action!=='reject'))throw fail(409,'Review a pending reward, or cancel an approval before preparing its transfer');
 if([a.user_id,a.asker_id].includes(req.user.id))throw fail(403,'A different administrator must review rewards involving their own account');
 const note=text(req.body.note,40,3000,'Independent review evidence');if(!['approve','reject','hold'].includes(req.body.action))throw fail(400,'Choose a review action');let status=req.body.action==='approve'?'approved':req.body.action==='reject'?'rejected':'held',wallet=null,snapshot=null;
 if(status==='approved'){
  if(!s.enabled)throw fail(409,'Forum rewards are paused');const risk=await riskFor(a,db);if(risk.blocked.length)throw fail(409,risk.blocked.join('. '));if(risk.flags.length&&req.body.flags_reviewed!==true)throw fail(409,'Independently investigate and acknowledge the flagged activity');
  if(Date.now()-new Date(a.created_at).getTime()<s.cooldown_hours*3600000)throw fail(409,'The reward review cooldown has not elapsed');wallet=risk.wallet;snapshot=risk.snapshot;
  const [[day]]=await db.query("SELECT COALESCE(SUM(amount_hundredths),0) n FROM forum_awards WHERE status IN ('approved','prepared','submitted','paid','needs_review') AND DATE(reserved_at)=UTC_DATE()");
  const [[month]]=await db.query("SELECT COALESCE(SUM(amount_hundredths),0) n FROM forum_awards WHERE user_id=? AND status IN ('approved','prepared','submitted','paid','needs_review') AND reserved_at>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 30 DAY)",[a.user_id]);
  if(Number(day.n)+Number(a.amount_hundredths)>Number(s.daily_budget)||Number(month.n)+Number(a.amount_hundredths)>Number(s.user_monthly_cap))throw fail(409,'The daily budget or member rolling 30-day cap would be exceeded');
  const [[count]]=await db.query("SELECT COUNT(*) n FROM forum_awards WHERE topic_id=? AND kind=? AND status IN ('approved','prepared','submitted','paid','needs_review')",[a.topic_id,a.kind]);
  if(Number(count.n)>=(a.kind==='result'?1:risk.topic.max_rewarded_answers))throw fail(409,'This question has reached its reward limit');
 }
 await db.query('UPDATE forum_awards SET status=?,wallet_address=?,review_note=?,risk_snapshot=?,reviewed_by=?,reserved_at=IF(?=\'approved\',UTC_TIMESTAMP(),NULL) WHERE id=?',[status,wallet,note,snapshot,req.user.id,status,a.id]);await audit(db,req,'forum.reward.reviewed','ForumAward',a.id,{status,amount_hundredths:a.amount_hundredths,note});return {success:true,status};
})));
router.post(prefix+'/moderate',route(req=>transaction(pool,async db=>{root(req);await settings(db,true);const note=text(req.body.note,20,1000,'Moderation reason');if(req.body.restore===true)await db.query("UPDATE forum_topics SET status=IF(accepted_answer_id IS NULL,'open','resolved') WHERE id=?",[req.body.topic_id]);else await db.query("UPDATE forum_topics SET status='hidden' WHERE id=?",[req.body.topic_id]);await audit(db,req,'forum.topic.moderated','ForumTopic',req.body.topic_id,{note,restored:req.body.restore===true});return {success:true};})));
router.post(prefix+'/recheck',route(req=>transaction(pool,async db=>{
 root(req);await settings(db,true);const [[a]]=await db.query('SELECT * FROM forum_awards WHERE id=? FOR UPDATE',[req.body.id]);if(!a||!['approved','prepared'].includes(a.status))throw fail(409,'Only an approved unpaid reward can be rechecked');
 if([a.user_id,a.asker_id].includes(req.user.id))throw fail(403,'Independent administrator required');const risk=await riskFor(a,db);if(risk.blocked.length||risk.wallet!==a.wallet_address)throw fail(409,'Hard eligibility restrictions cannot be overridden');if(risk.flags.length&&req.body.flags_reviewed!==true)throw fail(409,'Investigate the flagged activity first');
 const note=text(req.body.note,40,3000,'Updated independent evidence');await db.query('UPDATE forum_awards SET risk_snapshot=?,review_note=?,reviewed_by=? WHERE id=?',[risk.snapshot,note,req.user.id,a.id]);await audit(db,req,'forum.reward.rechecked','ForumAward',a.id,{note});return {success:true};
})));
router.post(prefix+'/prepare',route(req=>transaction(pool,async db=>{
 root(req);const s=await settings(db,true);if(!s.enabled)throw fail(409,'Forum rewards are paused');const [[a]]=await db.query('SELECT * FROM forum_awards WHERE id=? FOR UPDATE',[req.body.id]);if(!a||!['approved','prepared'].includes(a.status))throw fail(409,'Approve and review this reward first');
 if([a.user_id,a.asker_id].includes(req.user.id))throw fail(403,'A different administrator must authorize this reward');const risk=await riskFor(a,db);if(risk.blocked.length||risk.wallet!==a.wallet_address||risk.snapshot!==a.risk_snapshot)throw fail(409,'Recipient or anti-abuse checks changed. Reconcile this reward before payment');
 if(a.status==='prepared'){if(await forumPaymentExpired(a.last_valid_block_height))throw fail(409,'The prepared transfer expired. Reconcile it before preparing a replacement');return {success:true,transaction:a.transaction_data,id:a.id,amount:displayDUC(a.amount_hundredths),wallet:a.wallet_address};}
 const prepared=await prepareForumPayment(a,req.body.signer);await db.query("UPDATE forum_awards SET status='prepared',transaction_data=?,last_valid_block_height=? WHERE id=?",[prepared.transaction,prepared.last_valid_block_height,a.id]);await audit(db,req,'forum.reward.prepared','ForumAward',a.id,{amount_hundredths:a.amount_hundredths,wallet:a.wallet_address});return {success:true,...prepared,id:a.id,amount:displayDUC(a.amount_hundredths),wallet:a.wallet_address};
})));
router.post(prefix+'/submit',route(async req=>{
 root(req);let validated;const a=await transaction(pool,async db=>{
  const s=await settings(db,true);if(!s.enabled)throw fail(409,'Forum rewards are paused');const [[award]]=await db.query('SELECT * FROM forum_awards WHERE id=? FOR UPDATE',[req.body.id]);if(!award||award.status!=='prepared')throw fail(409,'Reward is already submitted or needs review');if([award.user_id,award.asker_id].includes(req.user.id))throw fail(403,'A different administrator must authorize this reward');
  const risk=await riskFor(award,db);if(risk.blocked.length||risk.wallet!==award.wallet_address||risk.snapshot!==award.risk_snapshot)throw fail(409,'Reward eligibility changed');if(await forumPaymentExpired(award.last_valid_block_height))throw fail(409,'Transaction expired');
  if(typeof req.body.transaction!=='string'||req.body.transaction.length>10000)throw fail(400,'Signed transfer required');validated=validateSignedForumPayment(award.transaction_data,req.body.transaction,await forumVault());
  await db.query("UPDATE forum_awards SET status='submitted',signature=?,transaction_data=? WHERE id=?",[validated.signature,req.body.transaction,award.id]);await audit(db,req,'forum.reward.submitted','ForumAward',award.id,{signature:validated.signature});return award;
 });
 try{await submitForumPayment(validated.bytes);}catch{/* Persisted signature is authoritative; never issue a replacement automatically. */}
 await reconcile();return {success:true,id:a.id,signature:validated.signature,message:'Submitted for confirmation. Refresh to check the on-chain result.'};
}));
export default router;



