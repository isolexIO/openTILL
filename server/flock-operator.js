import {randomBytes,randomUUID} from 'node:crypto';
import {validWalletAddress, validWalletSignature, verifyWalletSignature} from './wallet-signature.js';
import {audit, fail} from './workflow-store.js';
import {digest} from './flock-relay.js';
import {operatorAllowed} from './flock-store.js';

const site='https://main.opentill.io';
const cookie='__Host-openTILL-Flock';
const options={secure:true,httpOnly:true,sameSite:'strict',path:'/'};
const lifetime=4*60*60*1000;
const missing=()=>fail(401,'Sign in with your operator wallet to open the Flock dashboard.');
const denied=()=>fail(403,'This wallet does not have an active Flock assignment. Use the wallet linked to the invited account.');
const secret=()=>randomBytes(32).toString('base64url');
const validKey=value=>typeof value==='string' && /^[\w-]{43}$/.test(value);

function sessionKey(req){
  const token=req.get('Cookie')?.split(/;\s*/).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
  return validKey(token)?digest(token):null;
}

// Exact Solana address and active node ownership must both still match. Lookup
// separately because older wallet and user tables have different collations.
async function operatorFor(db,address){
  const [[wallet]]=await db.query('SELECT user_id FROM user_wallets WHERE BINARY wallet_address=BINARY ? LIMIT 1',[address]);
  if(!wallet) throw denied();
  const [[user]]=await db.query('SELECT id,role,status,profile FROM users WHERE id=? LIMIT 1',[wallet.user_id]);
  if(!operatorAllowed(user)) throw denied();
  const [[node]]=await db.query('SELECT id FROM flock_nodes WHERE operator_id=? LIMIT 1',[user.id]);
  if(!node) throw denied();
  return user;
}

// These are deliberately opaque, process-local Flock sessions. They are not
// platform JWTs and cannot be used for merchant, payout, wallet or admin calls.
// A process restart drops outstanding challenges and operator sessions.
export function operatorAccess(db,clock=Date.now) {
  const challenges=new Map(),sessions=new Map();
  function trim(store,limit) {
    const now=clock();
    for(const [key,row] of store) {
      if(row.until>now) break;
      store.delete(key);
    }
    if(store.size>=limit) throw fail(429,'Too many sign-in requests. Please try again shortly.');
  }
  function check(req){
    if(req.get('Origin')!==site || !req.is('application/json') || req.get('Authorization')) {
      throw fail(403,'Use the dedicated operator sign-in page on main.opentill.io.');
    }
  }
  function challenge(req){
    check(req);
    const address=req.body?.address;
    if(!validWalletAddress(address))throw fail(400,'Select a Solana wallet.');
    trim(challenges,2048);
    const nonce=secret(),until=clock()+300000;
    const message=['openTILL Flock operator sign-in',site,
      'Sign in to your assigned node dashboard. This does not authorize any payment or wallet transfer.',
      'Wallet '+address,'Nonce '+nonce,'Expires '+new Date(until).toISOString()].join('\n');
    challenges.set(digest(nonce),{address,message,until});
    return {nonce,message};
  }
  async function verify(req,res){
    check(req);
    const {nonce,address,signature}=req.body||{};
    if(!validKey(nonce)||!validWalletSignature(address,signature))throw fail(400,'Invalid operator proof.');
    const key=digest(nonce),entry=challenges.get(key);
    challenges.delete(key);
    if(!entry||entry.until<=clock()||entry.address!==address||!verifyWalletSignature(address,entry.message,signature)){
      throw fail(401,'Operator proof expired or invalid. Connect your wallet again.');
    }
    const user=await operatorFor(db,address);
    const id=randomUUID();
    await audit(db,{user,ip:req.ip},'flock.operator_login','Flock',id);
    sessions.delete(sessionKey(req));
    trim(sessions,1024);
    const token=secret();
    sessions.set(digest(token),{address,userId:user.id,role:user.role,until:clock()+lifetime,id});
    res.cookie(cookie,token,{...options,maxAge:lifetime});
    return {success:true};
  }
  async function actor(req) {
    check(req);
    const key=sessionKey(req),entry=sessions.get(key);
    if(!entry||entry.until<=clock()){sessions.delete(key);throw missing();}
    let user;
    try {user=await operatorFor(db,entry.address);}
    catch (err) {if(err.status===403)sessions.delete(key);throw err;}
    if(!sessions.has(key)||entry.userId!==user.id||entry.role!==user.role) {
      sessions.delete(key);
      throw missing();
    }
    if(req.body?.action==='code' && req.body?.session_id!==entry.id)throw missing();
    return {user,body:req.body,ip:req.ip,walletAuth:entry.address,operatorSession:entry.id};
  }
  function logout(req,res){
    check(req);
    sessions.delete(sessionKey(req));
    res.clearCookie(cookie,options);
    return {success:true};
  }
  return {challenge,verify,actor,logout};
}
