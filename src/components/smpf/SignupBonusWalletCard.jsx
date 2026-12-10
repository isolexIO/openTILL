import { useEffect, useRef, useState } from 'react';
import nacl from 'tweetnacl';
import { openTILL } from '@/api/openTILLClient';
import { getSession } from '@/lib/smpfWalletStore';
import { b64ToBuf } from '@/lib/smpfCrypto';
import { Button } from '@/components/ui/button';
export default function SignupBonusWalletCard({address,secretKeyB64,customerId,sessionPin}) {
 const [result,setResult]=useState(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const credentials=useRef({secretKeyB64,customerId,sessionPin});credentials.current={secretKeyB64,customerId,sessionPin};
 const token=useRef(null),tokenTime=useRef(0),running=useRef(false);
 async function auth(){const c=credentials.current;if(!c.customerId)return null;if(!token.current || Date.now()-tokenTime.current>240000){const response=await openTILL.functions.invoke('manageCustomerPortal',{action:'wallet_bonus_session',customer_id:c.customerId,pin:c.sessionPin});token.current=response.data.bonus_token;tokenTime.current=Date.now();}return token.current;}
 async function start(){
  if(running.current||!address)return;running.current=true;setBusy(true);setMessage('');
  try{
   const bonusToken=await auth(),challenge=await openTILL.signupBonus.challenge(address,bonusToken);
   if(!challenge.eligible){setResult(challenge.award||null);setMessage('');return;}
   const session=getSession(),secret=credentials.current.secretKeyB64||(session?.address===address?session.secretKeyB64:null);
   if(!secret){setMessage(`${challenge.amount} DUC signup bonus available. Unlock this SMPF wallet to verify ownership and receive it.`);return;}
   const key=nacl.sign.keyPair.fromSecretKey(b64ToBuf(secret));
   // Only a detached proof signature leaves the device. The wallet private key stays local.
   const signature=Array.from(nacl.sign.detached(new TextEncoder().encode(challenge.message),key.secretKey));
   const response=await openTILL.signupBonus.claim({nonce:challenge.nonce,signature},bonusToken);setResult(response.award);
  }catch(error){setMessage(error.status===401?'Sign in to your account to receive its wallet signup bonus.':error.message||'Signup bonus is temporarily unavailable.');}
  finally{running.current=false;setBusy(false);}
 }
 useEffect(()=>{token.current=null;setResult(null);void start();},[address,customerId]);
 useEffect(()=>{if(!result||!['queued','ready','confirming'].includes(result.status))return;const timer=setInterval(()=>{auth().then(bonusToken=>openTILL.signupBonus.status(bonusToken)).then(data=>setResult(data.award)).catch(()=>{});},10000);return()=>clearInterval(timer);},[result?.status]);
 if(!result&&!message&&!busy)return null;
 const labels={queued:'Queued for delivery',ready:'Sending to your wallet',confirming:'Confirming on Solana',paid:'Deposited into your wallet',needs_review:'Delivery needs administrator review'};
 return <div className="rounded-xl border border-emerald-400/50 bg-slate-950 p-4 text-left text-white space-y-2">
 <h3 className="font-bold text-emerald-200">$DUC signup bonus</h3>
 {busy&&<p className="text-sm">Checking your account and wallet…</p>}
 {result&&<><p className="text-xl font-bold">{Number(result.amount).toLocaleString(undefined,{maximumFractionDigits:9})} DUC</p><p className="text-sm">{labels[result.status]||result.status}</p><p className="text-xs break-all">Destination: {result.wallet_address}</p>{result.signature&&result.status==='paid'&&<a className="text-emerald-200 underline text-sm" href={'https://explorer.solana.com/tx/'+encodeURIComponent(result.signature)} target="_blank" rel="noopener noreferrer">View confirmed transfer</a>}</>}
 {message&&<p className="text-sm text-white/90">{message}</p>}
 {!busy&&!result&&message&&!message.startsWith('No signup bonus')&&<Button variant="outline" className="bg-transparent border-white/40 text-white" onClick={start}>Check signup bonus</Button>}
 </div>;
}
