import {useQuoteExpiry} from '@/lib/useQuoteExpiry';
import {paymentQuoteState} from '@/lib/paymentQuoteExpiry';
import {useEffect,useRef,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import useDUCOnramp from '@/hooks/useDUCOnramp';
import {verifiedOnrampWallet,suggestedTopUpUSD,validTopUpUSD,validateTopUpResponse} from '@/lib/ducOnramp';
import {formatDUC,formatUSD} from '@/lib/ducPricing';
import {Button} from '@/components/ui/button';
import {CreditCard,ExternalLink,RefreshCw} from 'lucide-react';

export default function DUCTopUp({walletAddress,usdEstimate,requiredDuc,onBalanceRefresh,showUnavailable=true}) {
  const {ready,status,isLoading,refetch}=useDUCOnramp();
  const [usdAmount,setUsdAmount]=useState(()=>suggestedTopUpUSD(usdEstimate));
  const [session,setSession]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[ownBalance,setOwnBalance]=useState(null);
  const [verifiedWallet,setVerifiedWallet]=useState('');
  const {expired:linkExpired,secondsLeft:linkSeconds}=useQuoteExpiry(session?.expiresAt);
  useEffect(()=>{let active=true;setVerifiedWallet('');if(ready)openTILL.functions.invoke('getDUCOnrampWallet',{}).then(({data})=>{const address=verifiedOnrampWallet(data);if(active){setVerifiedWallet(address);if(address!==walletAddress)setError('The wallet shown here differs from your verified top-up wallet. Refresh and select your verified wallet before continuing.');}}).catch(e=>{if(active)setError(e.response?.data?.error||e.message||'Verify your Solana wallet to enable top-ups.');});return()=>{active=false};},[ready,walletAddress]);
  const refreshCallback=useRef(onBalanceRefresh);refreshCallback.current=onBalanceRefresh;
  const inputRef=useRef({walletAddress,usdAmount});inputRef.current={walletAddress,usdAmount,verifiedWallet};
  useEffect(()=>{setSession(null);setError('');setNotice('');setOwnBalance(null);setUsdAmount(suggestedTopUpUSD(usdEstimate));},[walletAddress,usdEstimate]);
  async function refreshBalance(){setBusy(true);setError('');try{const result=await refreshCallback.current?.();if(Number.isFinite(result?.ducBalance))setOwnBalance(result.ducBalance);setNotice('Balance refreshed. A provider return does not confirm delivery or pay your order. Check the actual DUC balance before continuing.');}catch{setError('Balance refresh is unavailable. Check your wallet before starting another purchase.');}finally{setBusy(false);}}
  useEffect(()=>{if(!session)return;const refresh=()=>{Promise.resolve(refreshCallback.current?.()).then(result=>{if(Number.isFinite(result?.ducBalance))setOwnBalance(result.ducBalance);}).catch(()=>setError('Balance refresh is unavailable. Check your wallet before another purchase.'));setNotice('Welcome back. Check your wallet balance, then refresh the order quote before paying.');};window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[session]);
  async function prepare(){const input={...inputRef.current};setBusy(true);setError('');setSession(null);try{if(!validTopUpUSD(input.usdAmount))throw new Error('Enter a USD budget from $1 to $10,000, with no more than two decimal places.');if(!ready||!walletAddress||verifiedWallet!==walletAddress)throw new Error('An eligible account and verified Solana wallet are required.');const {data}=await openTILL.functions.invoke('prepareDUCOnramp',{usd_amount:usdAmount});const url=validateTopUpResponse(data,{walletAddress:input.walletAddress,usdAmount:input.usdAmount});if(inputRef.current.walletAddress!==input.walletAddress||inputRef.current.usdAmount!==input.usdAmount||inputRef.current.verifiedWallet!==input.verifiedWallet)return;setSession({url,usdAmount:data.usd_amount,walletAddress:input.walletAddress,expiresAt:new Date(Date.now()+5*60000).toISOString()});}catch(e){setError(e.response?.data?.error||e.message||'Unable to prepare the top-up.');}finally{setBusy(false);}}
  if(!ready) return showUnavailable?<section className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950">
    <h3 className="font-bold">Need DUC?</h3><p>Open your wallet to check your DUC balance and available funding options. Confirm DUC arrived before requesting a fresh purchase quote.</p>
    <a className="inline-block font-bold underline" href="/SMPFWallet" target="_blank" rel="noopener noreferrer">Open wallet</a>
  </section>:null;
  return <section className="rounded-xl border border-indigo-200 bg-white p-4 text-slate-900 space-y-3">
    <h3 className="flex items-center gap-2 font-bold"><CreditCard className="h-5 w-5 text-indigo-700"/>Add DUC with a card</h3>
    {!ready?<><p className="text-sm text-slate-600">{isLoading?'Checking availability…':status?.message||'Card-funded DUC purchases are not available yet. Provider approval and token availability must be confirmed.'}</p><Button size="sm" variant="outline" onClick={()=>refetch()}>Check availability</Button></>:<>
      <p className="text-sm">Buy DUC into your own Solana wallet through MoonPay. This is a wallet top-up; paying your openTILL order is a separate step.</p>
      {Number(requiredDuc)>0&&<p className="rounded bg-indigo-50 p-3 text-sm">Current order quote: <strong>{formatDUC(requiredDuc)} DUC</strong>{Number(usdEstimate)>0&&<> ({formatUSD(usdEstimate)} USD)</>}. Your order quote can expire while you fund your wallet.</p>}
      <p className="break-all text-xs"><strong>Receiving wallet:</strong> {walletAddress||'Connect and verify your own SMPF wallet first.'}</p>
      <label className="block text-sm font-medium">Purchase budget (USD)<input type="number" min="1" max="10000" step="0.01" className="mt-1 block w-full rounded border border-slate-300 bg-white p-3 text-slate-900" value={usdAmount} disabled={busy} onChange={e=>{setUsdAmount(e.target.value);setSession(null);}}/></label>
      <p className="text-xs leading-5 text-slate-600">Enter $1–$10,000 USD. MoonPay’s minimum may be higher. It shows its current DUC quote, fees and location/identity requirements before you pay. This USD budget does not guarantee an exact DUC amount. Keep enough SOL for your later order payment.</p>
      {!session||session.walletAddress!==walletAddress?<Button className="w-full bg-indigo-700 text-white hover:bg-indigo-800" disabled={busy||!walletAddress||verifiedWallet!==walletAddress||!validTopUpUSD(usdAmount)} onClick={prepare}>{busy?'Preparing…':'Buy DUC with a card'}</Button>:<>
        {linkExpired?<><p className="text-sm text-amber-800">This prepared link is old. If you already made a purchase, check delivery before creating another link.</p><Button variant="outline" disabled={busy||verifiedWallet!==walletAddress} onClick={prepare}>Refresh MoonPay link</Button></>:<><p className="text-xs text-slate-600">Open this link within {Math.floor(linkSeconds/60)}:{String(linkSeconds%60).padStart(2,'0')}. If your network changes, refresh the link.</p><a href={session.url} onClick={event=>{if(paymentQuoteState(session.expiresAt).expired){event.preventDefault();setError('This link expired. Check any existing purchase before refreshing it.');}}} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 rounded-lg bg-indigo-700 px-4 py-3 font-semibold text-white">Review {formatUSD(session.usdAmount)} USD on MoonPay<ExternalLink className="h-4 w-4"/></a></>}
        <p className="text-xs text-slate-600">After MoonPay, refresh your wallet. Confirm DUC arrived before buying again. Return to the order and request a fresh DUC quote before you approve its payment.</p>
        <Button className="w-full" variant="outline" disabled={busy} onClick={refreshBalance}><RefreshCw className="mr-2 h-4 w-4"/>{busy?'Refreshing…':'I returned — refresh my wallet'}</Button>
      </>}
    </>}
    {ownBalance!==null&&<p className="text-sm font-semibold">Wallet balance: {formatDUC(ownBalance)} DUC</p>}
    {notice&&<p role="status" className="text-sm text-slate-700">{notice}</p>}{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  </section>;
}

export function AuthenticatedDUCTopUp({usdEstimate,requiredDuc}) {
  const {ready}=useDUCOnramp(),[walletAddress,setWalletAddress]=useState(''),[balance,setBalance]=useState(null);
  useEffect(()=>{let active=true;setWalletAddress('');if(ready)openTILL.functions.invoke('getDUCOnrampWallet',{}).then(({data})=>{const address=verifiedOnrampWallet(data);if(active)setWalletAddress(address);}).catch(()=>{});return()=>{active=false};},[ready]);
  async function refresh(){const {data}=await openTILL.functions.invoke('getDucBalance',{address:walletAddress});if(data?.success!==true||!Number.isFinite(data.ducBalance))throw new Error('Balance unavailable');setBalance(data.ducBalance);return data;}
  if(!ready||!walletAddress)return null;
  return <div className="w-full space-y-2"><DUCTopUp walletAddress={walletAddress} usdEstimate={usdEstimate} requiredDuc={requiredDuc} onBalanceRefresh={refresh} showUnavailable={false}/>{balance!==null&&<p className="text-sm">Your wallet balance: {formatDUC(balance)} DUC. This does not confirm order payment.</p>}</div>;
}
