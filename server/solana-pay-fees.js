import {PublicKey,SystemProgram} from '@solana/web3.js';
import {cardAdmin} from './card-gateways.js';
import {audit,fail,parse,transaction} from './workflow-store.js';

export const MAX_FEE_BPS=1000;
export function walletKey(value){
  try{
    if(typeof value!=='string'||value.length>44)throw Error();
    const key=new PublicKey(value);
    if(key.toBase58()!==value||key.equals(SystemProgram.programId)||!PublicKey.isOnCurve(key.toBytes()))throw Error();
    return key;
  }catch{throw fail(400,'Enter a valid Solana wallet address.');}
}
export function feeSettings(body){
  const {enabled,version,fee_bps,wallet}=body||{};
  if(typeof enabled!=='boolean'||!Number.isSafeInteger(version)||version<0)throw fail(400,'Refresh the fee settings before saving.');
  if(!Number.isInteger(fee_bps)||fee_bps<0||fee_bps>MAX_FEE_BPS||(enabled&&!fee_bps))throw fail(400,'Use a rate from 0.01% to 10% when enabled.');
  if(wallet!==''||enabled)walletKey(wallet);
  return {enabled,version,fee_bps,wallet};
}

export async function readFeeConfig(db,lock=false){
  const [[row]]=await db.query('SELECT enabled,fee_bps,wallet,version FROM solana_pay_fee_config WHERE id=1'+(lock?' FOR UPDATE':''));
  if(!row||![0,1].includes(Number(row.enabled)))throw fail(503,'Solana Pay fee configuration unavailable.');
  return feeSettings({...row,enabled:Number(row.enabled)===1});
}

async function admin(db,req,lock=false){
  const user=cardAdmin(req);
  if(req.demoSession||user.is_demo||user.demo_session_id)throw fail(403,'Exit demo mode.');
  const [[row]]=await db.query('SELECT role,status,profile FROM users WHERE id=?'+(lock?' FOR UPDATE':''),[user.id]);
  const profile=parse(row?.profile);
  if(!row||row.status!=='active'||row.role!==user.role||profile.is_demo||profile.demo_session_id)throw fail(403,'Active Super Admin required.');
}
export async function adminFeeConfig(db,req){
  await admin(db,req);
  return {success:true,config:await readFeeConfig(db)};
}
export async function saveFeeConfig(db,req,rpcFor){
  await admin(db,req);
  const input=feeSettings(req.body);
  if(input.enabled){
    const account=await rpcFor('mainnet-beta').getAccountInfo(walletKey(input.wallet),'confirmed');
    if(!account||account.executable||!account.owner.equals(SystemProgram.programId)||account.data.length!==0)
      throw fail(400,'Use an existing Solana mainnet wallet holding SOL. A token account cannot receive all assets.');
  }
  return transaction(db,async conn=>{
    await admin(conn,req,true);
    const before=await readFeeConfig(conn,true);
    if(before.version!==input.version)throw fail(409,'Fee settings changed. Reload before saving.');
    await conn.query('UPDATE solana_pay_fee_config SET enabled=?,fee_bps=?,wallet=?,version=version+1,updated_by=? WHERE id=1',
      [input.enabled,input.fee_bps,input.wallet,req.user.id]);
    const config={...input,version:input.version+1};
    await audit(conn,req,'solana.platform_fee.updated','SolanaPayFee','1',{before,after:config});
    return {success:true,config};
  });
}

// The order amount stays in merchant revenue. The customer pays the separate fee.
export function quoteFee(usd,settings,recipient){
  if(!settings.enabled)return null;
  const cents=Math.round(usd*100);
  if(!Number.isSafeInteger(cents)||cents<=0||cents>99999999)throw fail(409,'Invalid Solana Pay total.');
  const feeCents=Math.floor((cents*settings.fee_bps+5000)/10000);
  if(!feeCents)return null;
  if(recipient===settings.wallet)throw fail(409,'The merchant and platform must use separate receiving wallets.');
  return {version:settings.version,bps:settings.fee_bps,recipient:settings.wallet,usd_cents:feeCents,total_cents:cents+feeCents};
}

export function tokenUnits(raw,decimals){
  const s=String(raw).padStart(decimals+1,'0');
  return decimals?s.slice(0,-decimals)+'.'+s.slice(-decimals):s;
}
