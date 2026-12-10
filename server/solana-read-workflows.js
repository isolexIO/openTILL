import {Router} from 'express';
import {Connection,PublicKey,Transaction} from '@solana/web3.js';
import {TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID} from '@solana/spl-token';
import QRCode from 'qrcode';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {list,fail,route,throttle,text} from './workflow-store.js';
const router=Router();
const rpc=()=>new Connection(process.env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com',{commitment:'confirmed',confirmTransactionInitialTimeout:30000});
export function publicKey(value){try{return new PublicKey(value);}catch{throw fail(400,'Valid Solana address required');}}
async function tokens(address){
  const connection=rpc(),owner=publicKey(address);
  const results=await Promise.all([TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID].map(async programId=>{
    const r=await connection.getParsedTokenAccountsByOwner(owner,{programId});return r.value.map(acc=>{const info=acc.account.data.parsed.info;return {mint:info.mint,decimals:Number(info.tokenAmount.decimals),balance:Number(info.tokenAmount.uiAmountString||0),rawAmount:info.tokenAmount.amount,programId:programId.toBase58(),sourceATA:acc.pubkey.toBase58()};});
  }));return results.flat();
}
router.post('/api/functions/getTokenAccounts',throttle(30),route(async req=>({success:true,tokens:await tokens(req.body?.address)})));
router.post('/api/functions/getDucBalance',throttle(30),route(async req=>{
  const settings=(await list(pool,'DUCWalletSettings'))[0]||(await list(pool,'DUCVaultSettings'))[0]||{};
  const mint=settings.verified_duc_mint||settings.duc_mint_address||settings.duc_token_mint||process.env.DUC_MINT_ADDRESS||'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4';
  const owner=publicKey(req.body?.address);
  const accounts=await rpc().getParsedTokenAccountsByOwner(owner,{mint:publicKey(mint)},'confirmed');
  const ducBalance=accounts.value.reduce((sum,account)=>{
    const amount=account.account.data.parsed.info.tokenAmount;
    return sum+Number(amount.uiAmountString);
  },0);
  if(!Number.isFinite(ducBalance)||ducBalance<0)throw fail(503,'DUC balance unavailable');
  return {success:true,ducBalance,mint};
}));
router.post('/api/functions/prepareSolanaSend',requireAuth,throttle(30),route(async req=>{
  const connection=rpc(),block=await connection.getLatestBlockhash('confirmed');
  const dest=req.body?.destATA?publicKey(req.body.destATA):null;
  const account=dest?await connection.getAccountInfo(dest):null;
  return {success:true,blockhash:block.blockhash,lastValidBlockHeight:block.lastValidBlockHeight,destExists:Boolean(account),destATAExists:Boolean(account),ataExists:Boolean(account),rentExemptLamports:await connection.getMinimumBalanceForRentExemption(165)};
}));
router.post('/api/functions/broadcastSolanaTx',requireAuth,throttle(10),route(async req=>{
  if(req.merchantPreview)throw fail(403,'Exit merchant preview before sending a wallet transaction');
  const serialized=text(req.body?.serializedTx,2000);
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(serialized))throw fail(400,'Signed transaction required');
  const bytes=Buffer.from(serialized,'base64');if(bytes.length>1232)throw fail(400,'Transaction is too large');
  let tx;try{tx=Transaction.from(bytes);}catch{throw fail(400,'Invalid transaction encoding');}
  if(!tx.verifySignatures())throw fail(400,'Transaction signature validation failed');
  const connection=rpc();const signature=await connection.sendRawTransaction(bytes,{skipPreflight:false,maxRetries:3});
  // A submission is not a confirmed payment. The caller displays the distinction.
  const status=(await connection.getSignatureStatuses([signature])).value[0];
  if(status?.err)throw fail(409,'Solana rejected the transaction');
  return {success:true,signature,confirmed:['confirmed','finalized'].includes(status?.confirmationStatus)};
}));
router.post('/api/functions/generateSolanaPayQR',throttle(30),route(async req=>{
  const paymentUrl=text(req.body?.paymentUrl,1500);if(!paymentUrl.startsWith('solana:'))throw fail(400,'Solana Pay URL required');
  const size=Math.max(160,Math.min(800,Number(req.body?.size)||400));
  const image=await QRCode.toDataURL(paymentUrl,{width:size,margin:2,errorCorrectionLevel:'M'});return {success:true,qrCodeDataUrl:image,qrCode:image};
}));
export default router;
