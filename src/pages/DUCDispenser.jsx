import QuickGuide from '@/components/support/QuickGuide';
import {authHref} from '@/lib/canonicalAuth';
import AdPlacement from '@/components/advertising/AdPlacement';
import {useDUCMarket} from '@/lib/useDUCMarket';
import {formatUSD,formatDUC} from '@/lib/ducPricing';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useWallet} from '@solana/wallet-adapter-react';
import {WalletMultiButton} from '@solana/wallet-adapter-react-ui';
import {Transaction} from '@solana/web3.js';
import bs58 from 'bs58';
import {Activity,Loader2,RefreshCw,ShoppingBag,Wallet} from 'lucide-react';
import {Button} from '@/components/ui/button';
import SolanaWalletProvider from '@/components/auth/SolanaWalletProvider';
import RestoreWallet from '@/components/smpf/RestoreWallet';
import {DUC_LOGO_URL} from '@/lib/smpfConstants';
import {useQuoteExpiry} from '@/lib/useQuoteExpiry';
import {loadSMPFDispenserWallets,signSMPFDispenserTransaction} from '@/lib/smpfDispenserWallet';
import {validateDispenserPurchase,validateDispenserSignedTransaction} from '../../shared/dispenser-purchase.js';
import {dispenserPendingKey,readPendingPurchase,savePendingPurchase} from '../../shared/dispenser-pending.js';

const encodeTransaction=bytes=>btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(''));
const json=async(path,body)=>{
  const response=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json();if(!response.ok)throw Error(data.error||'Dispenser request failed');return data;
};
const shortAddress=address=>address?`${address.slice(0,6)}…${address.slice(-6)}`:'';
const solAmount=lamports=>(Number(lamports)/1e9).toLocaleString(undefined,{maximumFractionDigits:9});

function Dispenser({embedded=false,customerContext=null}){
  const {market,refetch:refreshRate}=useDUCMarket();
  const {publicKey,connected,signTransaction}=useWallet();
  const [mode,setMode]=useState(()=>embedded||new URLSearchParams(window.location.search).get('wallet')==='smpf'?'smpf':'external');
  const [config,setConfig]=useState(null),[feed,setFeed]=useState([]),[usdc,setUsdc]=useState('1');
  const [quote,setQuote]=useState(null),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[pending,setPending]=useState(null);
  const [localContext,setLocalContext]=useState(null),[localAddress,setLocalAddress]=useState(''),[walletLoading,setWalletLoading]=useState(false),[walletError,setWalletError]=useState('');
  const [password,setPassword]=useState(''),[restore,setRestore]=useState(false);
  const [trackingReady,setTrackingReady]=useState(false);
  const buyer=mode==='smpf'?localAddress:(connected?publicKey?.toBase58()||'':'');
  const pendingKey=dispenserPendingKey(mode,localContext,buyer);
  const current=useRef(null),generation=useRef(0),walletGeneration=useRef(0),alive=useRef(true);
  current.current={mode,buyer,usdc,customerContext,pendingKey};
  const {expired,secondsLeft}=useQuoteExpiry(quote?.expires_at);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;walletGeneration.current++;};},[]);
  useEffect(()=>{generation.current++;setQuote(null);setPassword('');setStatus('');setRestore(false);},[mode,buyer,usdc,customerContext?.customerId,customerContext?.customerKey,customerContext?.sessionPin,customerContext?.walletAddress]);
  useEffect(()=>{setTrackingReady(false);try{const saved=readPendingPurchase(window.sessionStorage,pendingKey,buyer);setPending(saved);setTrackingReady(true);if(saved)setStatus('A previous purchase needs a status check before you buy again.');}catch(error){setStatus(error.message);}},[pendingKey,buyer]);

  const refresh=useCallback(async()=>{try{
    const c=await json('/api/duc-dispenser');if(!alive.current)return;setConfig(c);
    if(c.liveFeed){const f=await json('/api/duc-dispenser/feed');if(alive.current)setFeed(f.sales||[]);}else setFeed([]);
  }catch(error){if(alive.current)setStatus(error.message);}},[]);
  useEffect(()=>{refresh();const timer=setInterval(refresh,15000);return()=>clearInterval(timer);},[refresh]);
  const loadLocalWallets=useCallback(async()=>{
    const request=++walletGeneration.current;setWalletLoading(true);setWalletError('');
    try{
      const context=await loadSMPFDispenserWallets(customerContext);
      if(!alive.current||request!==walletGeneration.current)return;
      setLocalContext(context);setLocalAddress(previous=>context.wallets.some(w=>w.address===previous)?previous:(context.boundAddress?(context.wallets.find(w=>w.address===context.boundAddress)?.address||''):(context.wallets[0]?.address||'')));
    }catch(error){if(alive.current&&request===walletGeneration.current){setLocalContext(null);setLocalAddress('');setWalletError(error.message||'Sign in to use your SMPF wallet.');}}
    finally{if(alive.current&&request===walletGeneration.current)setWalletLoading(false);}
  },[customerContext?.customerId,customerContext?.customerKey,customerContext?.sessionPin,customerContext?.walletAddress]);
  useEffect(()=>{if(mode==='smpf')loadLocalWallets();return()=>{walletGeneration.current++;};},[mode,loadLocalWallets]);

  async function openRestore(){
    const request=generation.current;
    setBusy(true);setWalletError('');
    try{
      const fresh=await loadSMPFDispenserWallets(customerContext);
      if(!alive.current||request!==generation.current)return;
      if(fresh.kind!==localContext?.kind||fresh.identityId!==localContext?.identityId||fresh.ownerId!==localContext?.ownerId||fresh.boundAddress!==localContext?.boundAddress)throw Error('Your account changed. Refresh the SMPF wallet selection before restoring.');
      if(alive.current){setLocalContext(fresh);setRestore(true);}
    }catch(error){if(alive.current&&request===generation.current)setWalletError(error.message);}
    finally{if(alive.current)setBusy(false);}
  }

  async function getQuote(){
    if(!buyer||busy||pending||!trackingReady)return;
    const request=++generation.current,input={...current.current};
    setBusy(true);setQuote(null);setPassword('');setStatus('Preparing your purchase quote…');
    try{
      if(input.mode==='smpf'){
        const fresh=await loadSMPFDispenserWallets(input.customerContext);
        if(fresh.kind!==localContext?.kind||fresh.ownerId!==localContext?.ownerId||fresh.identityId!==localContext?.identityId||fresh.boundAddress!==localContext?.boundAddress||!fresh.wallets.some(w=>w.address===input.buyer))throw Error('Your account or SMPF wallet changed. Refresh the wallet selection.');
      }
      const q=await json('/api/duc-dispenser/quote',{buyer:input.buyer,usdc:input.usdc});
      const validated=validateDispenserPurchase(q,{buyer:input.buyer,requestedUsdc:input.usdc,config});
      if(request!==generation.current||!alive.current)return;
      setQuote({...q,review:validated.summary,configSnapshot:config,requestedUsdc:input.usdc,walletMode:input.mode});setStatus('Review the payment, delivery address and SOL costs below.');
    }catch(error){if(request===generation.current&&alive.current)setStatus(error.message);}
    finally{if(alive.current)setBusy(false);}
  }

  async function checkPurchase(purchase,repeat=false){
    const request=generation.current,trackingKey=pendingKey;
    const isCurrent=()=>alive.current&&request===generation.current&&current.current.pendingKey===trackingKey;
    for(let i=0;i<(repeat?12:1);i++){
      if(!isCurrent())return;
      try{
        const state=await json('/api/duc-dispenser/status',{id:purchase.id,signature:purchase.signature,transaction:purchase.transaction});
        if(!isCurrent())return;
        if(state.retryAllowed===true&&['failed','expired'].includes(state.state)){window.sessionStorage.removeItem(trackingKey);setPending(null);setStatus(state.state==='failed'?'Solana rejected this purchase. You can request a new quote.':'The previous transaction expired without confirmation. You can request a new quote.');return;}
        const result=await json('/api/duc-dispenser/confirm',{id:purchase.id,signature:purchase.signature});
        if(!isCurrent())return;
        if(result.success){window.sessionStorage.removeItem(trackingKey);setStatus(`Purchase complete: ${purchase.duc} DUC delivered, including ${purchase.bonus} bonus DUC.`);setPending(null);await refresh();return;}
      }catch(error){if(!isCurrent())return;if(error.message!=='Transaction is not confirmed yet'){setStatus(`${error.message} Check this transaction before starting another purchase.`);return;}}
      if(repeat&&i<11)await new Promise(resolve=>setTimeout(resolve,2500));
    }
    if(isCurrent())setStatus('This purchase is still confirming. Check its status before starting another purchase.');
  }

  async function buy(){
    if(!quote||busy||pending||expired)return;
    const request=generation.current,input={...current.current},purchaseQuote=quote;
    setBusy(true);setStatus(mode==='smpf'?'Approving with your SMPF wallet on this device…':'Review the USDC payment and DUC delivery in your wallet.');
    try{
      if(input.buyer!==purchaseQuote.buyer||input.mode!==purchaseQuote.walletMode)throw Error('Wallet changed. Request a fresh quote.');
      const options={buyer:input.buyer,requestedUsdc:purchaseQuote.requestedUsdc,config:purchaseQuote.configSnapshot};
      const {transaction:original}=validateDispenserPurchase(purchaseQuote,options);
      const transaction=Transaction.from(original.serialize({requireAllSignatures:false}));
      let signed;
      if(input.mode==='smpf')signed=await signSMPFDispenserTransaction({transaction,address:input.buyer,password,context:localContext,customerContext:input.customerContext});
      else{if(!signTransaction)throw Error('This external wallet cannot sign the purchase transaction.');signed=await signTransaction(transaction);}
      if(request!==generation.current||!alive.current||current.current.buyer!==input.buyer||current.current.pendingKey!==input.pendingKey)throw Error('Wallet or amount changed. The purchase was not submitted.');
      validateDispenserPurchase(purchaseQuote,options);validateDispenserSignedTransaction(signed,original,{buyer:input.buyer});
      const signature=bs58.encode(signed.signature),purchase={id:purchaseQuote.id,signature,buyer:input.buyer,duc:purchaseQuote.duc,bonus:purchaseQuote.bonus,transaction:encodeTransaction(signed.serialize())};
      // A lost submit response must not lead to a fresh purchase before checking this signature.
      savePendingPurchase(window.sessionStorage,pendingKey,purchase);
      setPending(purchase);setQuote(null);setPassword('');
      try{const result=await json('/api/duc-dispenser/submit',{id:purchase.id,transaction:purchase.transaction});if(result.signature!==signature)throw Error('Unexpected transaction response. Check the signed transaction on Solana.');}
      catch(error){if(alive.current&&request===generation.current&&current.current.pendingKey===pendingKey)setStatus(`${error.message} Check transaction status before another purchase.`);return;}
      if(!alive.current||request!==generation.current||current.current.pendingKey!==pendingKey)return;
      setStatus('Purchase submitted; waiting for Solana confirmation…');await checkPurchase(purchase,true);
    }catch(error){if(alive.current)setStatus(error.message||'Purchase did not complete.');}
    finally{if(alive.current){setBusy(false);setPassword('');}}
  }

  const disabled=busy||!!pending;
  return <main className={embedded?'bg-slate-950 p-1 text-white':'relative isolate min-h-screen overflow-hidden bg-slate-950 px-4 pb-14 pt-7 text-white sm:px-6 lg:py-14 lg:min-h-[max(960px,calc(35vw_+_300px))]'}>
    {!embedded&&<div className="pointer-events-none absolute inset-0 -z-10" aria-hidden="true"><img src="/duc-dispenser-vault-v1.png" alt="" width="1672" height="941" fetchPriority="high" className="hidden h-[960px] w-full object-cover object-[right_top] lg:block"/><div className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-950/20 to-transparent"/><div className="absolute inset-x-0 top-[650px] h-[320px] bg-gradient-to-b from-transparent to-slate-950"/></div>}
    <div className={embedded?'mx-auto max-w-2xl':'relative mx-auto max-w-7xl lg:static'}>
    {!embedded&&<a href="/" className="text-sm text-emerald-300 underline">← openTILL</a>}
    {!embedded&&<div className="-mx-4 mt-5 h-60 overflow-hidden sm:-mx-6 sm:h-80 lg:hidden"><img src="/duc-dispenser-vault-v1.png" alt="The openTILL DUC mascot holds an open vault door with DUC tokens spilling out." width="1672" height="941" fetchPriority="high" className="h-full w-full object-cover object-right"/></div>}
    {!embedded&&<aside aria-label="Dispenser sponsored offers" className="mt-5 lg:absolute lg:top-[max(620px,35vw)] lg:right-[calc(max(17.0625rem,16vw)_-_10.625rem)] lg:mt-0 lg:w-[340px]"><AdPlacement placement="duc_dispenser" compact /></aside>}
    <div className={embedded?'space-y-6':'mt-7 max-w-2xl space-y-6 lg:w-[55%] lg:pr-5 xl:w-full'}>
    <header className="space-y-3"><p className="text-sm font-semibold uppercase tracking-widest text-indigo-300">openTILL $DUC Vault</p><div className="flex items-center gap-4"><img src={DUC_LOGO_URL} alt="$DUC token" className="h-16 w-16 rounded-full object-cover ring-2 ring-indigo-400/40"/><h1 className="text-3xl font-black sm:text-4xl">$DUC Token Dispenser</h1> <QuickGuide topic="dispenser" /></div><p className="text-slate-300">Use your SMPF wallet or connect an external Solana wallet to buy DUC with USDC. Your payment and DUC delivery settle together in one transaction.</p></header>
    <section className="space-y-5 rounded-2xl border border-white/15 bg-slate-900/95 p-4 shadow-2xl shadow-black/20 backdrop-blur-sm sm:p-6">
      <div className="flex items-center justify-between gap-3"><span className="text-sm text-slate-300">Latest available CoinGecko price</span><Button variant="ghost" size="sm" onClick={()=>{refresh();refreshRate();}} disabled={busy}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button></div>
      <p className="text-2xl font-bold">{market?`${formatDUC(1/Number(market.usd_per_duc))} DUC / 1 USDC`:'Price unavailable'}</p>
      {market&&<p className="text-sm text-slate-300">1 DUC ≈ {formatUSD(market.usd_per_duc)} USD · <a className="underline" href={market.source_url} target="_blank" rel="noreferrer">CoinGecko (GeckoTerminal)</a>{market.last_trade_at&&<> · Last trade {new Date(market.last_trade_at).toLocaleString()}</>}</p>}
      <div className="flex justify-between text-sm text-slate-300"><span>Purchase bonus</span><span>{Number(config?.bonusPercent||0)}%</span></div>
      <div className="flex justify-between text-sm text-slate-300"><span>Vault inventory</span><span>{config?.inventory??'Checking…'} DUC</span></div>
      {!config?.enabled&&<p role="status" className="rounded bg-amber-950/60 p-3 text-sm text-amber-200">{config?.priceAvailable===false?'Purchases are unavailable until a CoinGecko price is available.':'The DUC dispenser is paused or the Vault needs more authorized inventory.'}</p>}
      <div className="grid grid-cols-2 gap-3" role="group" aria-label="Purchase wallet">{[['smpf','Use SMPF wallet'],['external','External wallet']].map(([value,label])=><button key={value} type="button" aria-pressed={mode===value} disabled={disabled} onClick={()=>{setMode(value);setRestore(false);}} className={'flex min-h-12 items-center justify-center gap-2 rounded-xl border p-3 text-sm font-bold disabled:opacity-50 '+(mode===value?'border-indigo-300 bg-indigo-600 text-white':'border-slate-600 bg-slate-950 text-slate-200 hover:bg-slate-800')}>{value==='smpf'?<img src={DUC_LOGO_URL} alt="" className="h-7 w-7"/>:<Wallet className="h-5 w-5"/>}{label}</button>)}</div>
      {mode==='external'?<WalletMultiButton className="!w-full !justify-center" disabled={disabled}/>:<div className="space-y-3 rounded-xl border border-indigo-400/20 bg-indigo-950/30 p-4">
        {walletLoading?<p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin"/>Finding your SMPF wallet…</p>:walletError?<><p role="status" className="text-sm text-amber-200">{walletError}</p>{!embedded&&<a href={authHref('/Login')} className="text-sm font-semibold text-indigo-200 underline">Sign in to openTILL</a>}<button className="ml-3 text-sm text-indigo-200 underline" onClick={loadLocalWallets}>Retry</button></>:<>
          {localContext?.wallets.length>0?<label className="block text-sm font-medium">Your SMPF wallet<select value={localAddress} disabled={disabled} onChange={event=>setLocalAddress(event.target.value)} className="mt-2 w-full rounded-lg border border-white/20 bg-slate-950 p-3 font-mono text-sm">{!localAddress&&<option value="" disabled>Select a saved wallet or restore your linked wallet</option>}{localContext.wallets.map(wallet=><option key={wallet.address} value={wallet.address}>{shortAddress(wallet.address)}</option>)}</select></label>:<p className="text-sm text-slate-200">Restore your SMPF wallet on this device to use the dispenser.</p>}
          {localAddress&&<p className="break-all font-mono text-xs text-indigo-200">Pays USDC and receives DUC: {localAddress}</p>}
          {localContext?.boundAddress&&!localContext.wallets.some(wallet=>wallet.address===localContext.boundAddress)&&<p className="break-all text-sm text-amber-200">Your linked SMPF wallet is not restored on this device: <span className="font-mono">{localContext.boundAddress}</span></p>}
          {localContext&&(!localContext.wallets.length||localContext.boundAddress&&!localContext.wallets.some(wallet=>wallet.address===localContext.boundAddress))&&<Button variant="outline" disabled={disabled} onClick={openRestore} className="border-indigo-400/40 bg-transparent text-white hover:bg-indigo-800">Restore SMPF wallet</Button>}
          {restore&&localContext&&<RestoreWallet expectedAddress={localContext.boundAddress||customerContext?.walletAddress} userId={localContext.ownerId} onBack={()=>setRestore(false)} onDone={()=>{setRestore(false);loadLocalWallets();}}/>}
          <p className="text-xs text-slate-400">Your wallet password approves this purchase locally. Your password and private key stay on this device.</p>
        </>}
      </div>}
      <div className="space-y-2"><label htmlFor="usdc-amount" className="text-sm font-medium">Pay with native USDC on Solana</label><div className="flex gap-2"><input id="usdc-amount" type="number" min="0.01" max="100000" step="0.01" value={usdc} disabled={disabled} onChange={e=>setUsdc(e.target.value)} className="min-w-0 flex-1 rounded-md border border-white/15 bg-slate-950 px-3 py-3 text-white"/><span className="self-center text-sm text-slate-300">USDC</span></div><p className="text-xs text-slate-400">Your selected wallet needs USDC for the purchase and SOL for network fees and any new token accounts.</p></div>
      {quote&&<div className="space-y-2 rounded-xl border border-emerald-400/30 bg-slate-950 p-4 text-sm"><h2 className="font-bold text-emerald-300">Review your purchase</h2><p>Pay: <strong>{quote.usdc} USDC ({formatUSD(quote.usdc)} USD)</strong></p><p>Base DUC: <strong>{quote.base_duc}</strong> · Bonus: <strong>{quote.bonus} DUC</strong></p><p>Total received: <strong>{quote.duc} DUC</strong></p><p className="break-all">Receiving wallet: <span className="font-mono">{quote.buyer}</span></p><p>Network fee: <strong>{solAmount(quote.review.networkFeeLamports)} SOL</strong></p><p>New token-account rent: <strong>{solAmount(quote.review.ataRentLamports)} SOL</strong></p><p>Maximum SOL cost: <strong>{solAmount(quote.review.maxSolCostLamports)} SOL</strong></p><p className={expired?'text-amber-300':'text-slate-400'}>{expired?'Quote expired. Request a fresh quote.':`Approve within ${Math.floor(secondsLeft/60)}:${String(secondsLeft%60).padStart(2,'0')}. The Solana blockhash may expire sooner.`}</p>{mode==='smpf'&&!expired&&<label className="block pt-2 font-medium">SMPF wallet password<input type="password" autoComplete="off" value={password} disabled={disabled} onChange={event=>setPassword(event.target.value)} className="mt-2 block w-full rounded-lg border border-white/20 bg-slate-900 p-3 text-white" placeholder="Approve on this device"/></label>}</div>}
      {pending?<div className="space-y-3 rounded-xl border border-amber-400/30 bg-amber-950/20 p-4 text-sm"><p>This signed purchase is awaiting confirmation. Check its status before paying again.</p><a className="break-all text-indigo-200 underline" href={`https://explorer.solana.com/tx/${pending.signature}`} target="_blank" rel="noreferrer">View transaction on Solana</a><Button disabled={busy} onClick={async()=>{setBusy(true);try{await checkPurchase(pending);}finally{setBusy(false);}}} className="w-full bg-indigo-600">Check transaction status</Button></div>:!quote||expired?<Button onClick={getQuote} disabled={!buyer||busy||(mode==='smpf'&&walletLoading)||!trackingReady||!config?.enabled||!market} className="w-full bg-indigo-600 py-6 font-bold hover:bg-indigo-500">{busy?<><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Preparing quote…</>:expired&&quote?'Get a fresh quote':'Get purchase quote'}</Button>:<Button onClick={buy} disabled={busy||mode==='smpf'&&!password} className="w-full bg-emerald-600 py-6 font-bold hover:bg-emerald-500">{busy?<><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Processing…</>:<><ShoppingBag className="mr-2 h-4 w-4"/>Approve {quote.usdc} USDC purchase</>}</Button>}
      {status&&<p role="status" className="break-all text-sm text-slate-300">{status}</p>}
      <p className="text-xs text-slate-400">Each quote uses the latest available CoinGecko price, even if the last trade was days ago. We check for price changes every 30 seconds, subject to provider rate limits. The purchase bonus is shown separately.</p>
    </section>
    {config?.liveFeed&&<section className="space-y-3 rounded-2xl border border-white/10 bg-slate-900 p-6"><h2 className="flex items-center gap-2 text-lg font-bold"><Activity className="h-5 w-5 text-emerald-400"/>Recent DUC purchases</h2>{feed.length?feed.map((sale,i)=><div key={sale.signature||i} className="flex flex-wrap justify-between gap-2 border-t border-white/10 py-2 text-sm"><span>{sale.buyer} bought {sale.duc_amount} DUC for {sale.usdc_amount} USDC</span><time className="text-slate-400">{new Date(sale.created_at).toLocaleString()}</time></div>):<p className="text-sm text-slate-400">Confirmed sales will appear here.</p>}</section>}
  </div></div>
  </main>;
}
export function SMPFDispenserPanel({customerContext}){return <SolanaWalletProvider localStorageKey="dispenserWalletName"><Dispenser embedded customerContext={customerContext}/></SolanaWalletProvider>;}
export default function DUCDispenserPage(){return <SolanaWalletProvider localStorageKey="dispenserWalletName"><Dispenser/></SolanaWalletProvider>;}
