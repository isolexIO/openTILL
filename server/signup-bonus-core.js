import crypto from 'node:crypto';
export const BONUS_GROUPS = ['customers','merchants','ambassadors','builders'];
export const fail = (status,message) => Object.assign(new Error(message),{status});
export const parse = value => typeof value==='string'?JSON.parse(value):(value||{});
export function bonusAmount(value,decimals=9) {
 const text=String(value??'').trim();
 if(!/^(0|[1-9]\d{0,8})(\.\d{1,9})?$/.test(text))throw fail(400,'Use a nonnegative DUC amount below 1 billion, with up to 9 decimals.');
 const [whole,fraction='']=text.split('.');
 if(fraction.length>decimals)throw fail(400,'Bonus has more decimal places than the DUC mint supports.');
 return BigInt(whole)*10n**BigInt(decimals)+BigInt(fraction.padEnd(decimals,'0')||'0');
}
export function bonusDisplay(raw,decimals=9) {const n=BigInt(raw),unit=10n**BigInt(decimals),f=(n%unit).toString().padStart(decimals,'0').replace(/0+$/,'');return String(n/unit)+(f?'.'+f:'');}
export function identityKey(email) {const value=String(email||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))throw fail(403,'A verified account email is required for a signup bonus.');return crypto.createHash('sha256').update('opentill-signup-bonus-v1:'+value).digest('hex');}
export function groupForRole(role) {
 if(role==='customer')return 'customers';
 if(['merchant','merchant_owner','merchant_admin','merchant_manager'].includes(role))return 'merchants';
 if(['ambassador','dealer','dealer_admin'].includes(role))return 'ambassadors';
 if(role==='builder')return 'builders';
 throw fail(403,'This account group is not eligible for a signup bonus.');
}
export async function awardOnce(db,{subject,subjectType,subjectId,group,address,amount,budget,day,nonceHash}) {
 // The caller holds config/challenge locks and runs this in one transaction.
 const [existing]=await db.query('SELECT id,subject_key,subject_type,subject_id,wallet_address,status,signature,amount,group_name FROM signup_bonus_awards WHERE subject_key=? OR (subject_type=? AND subject_id=?) OR BINARY wallet_address=BINARY ? FOR UPDATE',[subject,subjectType,subjectId,address]);
 if(existing.length){const award=existing.find(a=>a.subject_key===subject || (a.subject_type===subjectType && a.subject_id===subjectId));if(!award)throw fail(409,'This wallet has already received or reserved a signup bonus.');await db.query('UPDATE signup_bonus_challenges SET used_at=NOW() WHERE nonce_hash=?',[nonceHash]);return award;}
 const [[used]]=await db.query("SELECT COALESCE(SUM(amount),0) AS used FROM signup_bonus_awards WHERE award_day=? AND status NOT IN ('cancelled')",[day]);
 if(bonusAmount(used.used)+bonusAmount(amount)>bonusAmount(budget))throw fail(409,'The daily signup bonus budget is exhausted. Please try again later.');
 const id=crypto.randomUUID();
 await db.query("INSERT INTO signup_bonus_awards(id,subject_key,subject_type,subject_id,group_name,wallet_address,amount,status,award_day) VALUES(?,?,?,?,?,?,?,'queued',?)",[id,subject,subjectType,subjectId,group,address,amount,day]);
 await db.query('UPDATE signup_bonus_challenges SET used_at=NOW() WHERE nonce_hash=?',[nonceHash]);
 return {id,status:'queued',amount,group_name:group,wallet_address:address,signature:null};
}

export async function issueCustomerBonusSession(db,customer){const token=crypto.randomBytes(32).toString('hex');await db.query('DELETE FROM signup_bonus_sessions WHERE expires_at<?',[Date.now()]);await db.query('INSERT INTO signup_bonus_sessions(token_hash,customer_id,expires_at) VALUES(?,?,?)',[crypto.createHash('sha256').update(token).digest('hex'),customer.id,Date.now()+300000]);return {bonus_token:token,expires_in:300};}

export function settlementStatus(chainStatus,blockHeight,lastValidBlockHeight){if(chainStatus?.err)return 'needs_review';if(chainStatus && ['confirmed','finalized'].includes(chainStatus.confirmationStatus))return 'paid';if(Number(blockHeight)>Number(lastValidBlockHeight))return 'needs_review';return 'retry';}
export async function broadcastSignedAward(db,rpc,award){if(!award.signature||!award.transaction_data)throw fail(500,'Persisted signed transaction required.');const returned=await rpc.sendRawTransaction(Buffer.from(award.transaction_data,'base64'),{skipPreflight:false,maxRetries:0});if(returned!==award.signature)throw fail(503,'RPC returned an unexpected transaction signature.');await db.query("UPDATE signup_bonus_awards SET status='confirming' WHERE id=?",[award.id]);}
