import express,{Router} from 'express';
import {PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,createTransferCheckedInstruction,
  createTransferCheckedWithFeeInstruction
} from '@solana/spl-token';
import {get,fail,throttle} from './workflow-store.js';
import {requireCardGateway} from './card-gateways.js';
import {walletKey} from './solana-pay-fees.js';
import {SOLANA_TARGETS,solanaTargetType,assertSolanaSettlementTarget,merchantSolanaSettings} from './solana-pay-policy.js';

const origin='https://main.opentill.io';
const path='/api/solana-pay/request/:reference';
export const requestUrl=reference=>'solana:'+origin+'/api/solana-pay/request/'+reference;

function asset(intent){
  const mint=new PublicKey(intent.mint),program=new PublicKey(intent.platform_fee.program);
  if(!program.equals(TOKEN_PROGRAM_ID)&&!program.equals(TOKEN_2022_PROGRAM_ID))throw fail(409,'Unsupported token program.');
  return {mint,program,ata:owner=>getAssociatedTokenAddressSync(mint,owner,true,program)};
}

export function buildFeeTransaction(intent,account,blockhash){
  const fee=intent.platform_fee,payer=walletKey(account),reference=new PublicKey(intent.reference);
  if([intent.recipient,fee.recipient,intent.reference].includes(account)||intent.recipient===fee.recipient)
    throw fail(400,'Please pay from a separate wallet.');
  const tx=new Transaction({feePayer:payer,recentBlockhash:blockhash});
  const token=intent.mint?asset(intent):null;
  for(const leg of [intent,fee]){
    const owner=new PublicKey(leg.recipient),amount=BigInt(leg.gross_raw);
    let ix;
    if(token){
      const {mint,program,ata}=token,source=ata(payer),destination=ata(owner);
      tx.add(createAssociatedTokenAccountIdempotentInstruction(payer,destination,owner,mint,program));
      ix=fee.checked_fee
        ?createTransferCheckedWithFeeInstruction(source,mint,destination,payer,amount,intent.decimals,amount-BigInt(leg.raw_amount),[],program)
        :createTransferCheckedInstruction(source,mint,destination,payer,amount,intent.decimals,[],program);
    }else ix=SystemProgram.transfer({fromPubkey:payer,toPubkey:owner,lamports:amount});
    if(leg===intent)ix.keys.push({pubkey:reference,isSigner:false,isWritable:false});
    tx.add(ix);
  }
  return tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
}

// Balance deltas must be for two distinct destinations in the same confirmed transaction.
// The separate receipt lock prevents a signature from paying a second order.
export function splitReceived(intent,meta,names){
  const fee=intent.platform_fee;
  if(!fee||fee.recipient===intent.recipient||names.indexOf(intent.reference)<0)return false;
  try{
    const token=intent.mint?asset(intent):null;
    return [intent,fee].every(leg=>{
      const at=names.indexOf(token?token.ata(new PublicKey(leg.recipient)).toBase58():leg.recipient);
      if(at<0||BigInt(leg.raw_amount)<=0n)return false;
      if(!token){
        const old=meta.preBalances[at],now=meta.postBalances[at];
        return Number.isSafeInteger(old)&&Number.isSafeInteger(now)&&BigInt(now)-BigInt(old)===BigInt(leg.raw_amount);
      }
      const before=meta.preTokenBalances.find(p=>p.accountIndex===at),after=meta.postTokenBalances.find(p=>p.accountIndex===at);
      const valid=p=>p?.owner===leg.recipient&&p.mint===intent.mint&&p.programId===fee.program&&p.uiTokenAmount.decimals===intent.decimals;
      return valid(after)&&(!before||valid(before))&&BigInt(after.uiTokenAmount.amount)-BigInt(before?.uiTokenAmount.amount||0)===BigInt(leg.raw_amount);
    });
  }catch{return false;}
}

export async function activeFeeRequest(db,reference){
  if(!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(reference))throw fail(404,'Unknown request.');
  const intent=await get(db,'SolanaPaymentRequest',reference);
  if(!intent?.platform_fee||intent.reference!==reference||!['mainnet','mainnet-beta'].includes(intent.network))throw fail(404,'Unknown request.');
  if(intent.status!=='pending'||!(Date.parse(intent.expires_at)>Date.now()))throw fail(409,'This quote has closed.');
  await requireCardGateway('solana_pay',db);
  const type=solanaTargetType(intent.target_type),order=await get(db,SOLANA_TARGETS[type],intent.order_id);
  assertSolanaSettlementTarget(intent,order,type);
  const pay=merchantSolanaSettings(await get(db,'Merchant',intent.merchant_id));
  if(order.solana_payment_reference!==reference||pay.wallet_address!==intent.recipient||pay.accepted_token!==intent.token||
    (intent.token==='CUSTOM'&&pay.custom_token_mint!==intent.mint))throw fail(409,'Payment settings changed. Return to checkout.');
  return intent;
}

// Credential-free Solana Pay wallet callback. No cookies, user identity or generic API access.
export function walletRequestRouter(db,rpcFor){
  const router=Router();
  router.all(path,(req,res,next)=>{
    res.set({'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers':'Content-Type, Accept','Cache-Control':'no-store'});
    if(req.method==='OPTIONS')return res.sendStatus(204);
    next();
  },throttle(50));
  router.get(path,async(req,res)=>{
    try{
      await activeFeeRequest(db,req.params.reference);
      res.json({label:'openTILL',icon:origin+'/duc-token.png'});
    }catch(e){failure(res,e);}
  });
  router.post(path,express.json({limit:'1kb'}),async(req,res)=>{
    try{
      const account=req.body?.account;
      walletKey(account);
      const intent=await activeFeeRequest(db,req.params.reference);
      const {blockhash}=await rpcFor(intent.network).getLatestBlockhash('confirmed');
      if(!(Date.parse(intent.expires_at)>Date.now()))throw fail(409,'This quote has closed.');
      const transaction=buildFeeTransaction(intent,account,blockhash);
      const fee=intent.platform_fee;
      res.json({transaction,message:'openTILL $'+(fee.total_cents/100).toFixed(2)+' including $'+(fee.usd_cents/100).toFixed(2)+' platform fee'});
    }catch(e){failure(res,e);}
  });
  router.use(path,(err,req,res,next)=>res.status(400).json({message:'Invalid payment request.'}));
  return router;
}
function failure(res,e){
  if([400,404,409].includes(e.status))return res.status(e.status).json({message:e.message});
  res.status(503).json({message:'Cannot prepare payment right now.'});
}
