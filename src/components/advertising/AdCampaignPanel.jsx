import QuickGuide from '@/components/support/QuickGuide';
import {authHref} from '@/lib/canonicalAuth';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Transaction} from '@solana/web3.js';
import {Buffer} from 'buffer';
import {useWallet} from '@solana/wallet-adapter-react';
import {WalletMultiButton} from '@solana/wallet-adapter-react-ui';
import {ArrowLeft,CheckCircle2,Clock3,ImagePlus,Loader2,Megaphone,RefreshCw,ShieldCheck,Wallet} from 'lucide-react';
import {Button} from '@/components/ui/button';
import SolanaWalletProvider from '@/components/auth/SolanaWalletProvider';
import RestoreWallet from '@/components/smpf/RestoreWallet';
import {openTILL} from '@/api/openTILLClient';
import SiteCommerceCheckout from '@/components/payments/SiteCommerceCheckout';
import {DUC_LOGO_URL} from '@/lib/smpfConstants';
import {formatDUC,formatUSD,ducEstimate} from '@/lib/ducPricing';
import {useQuoteExpiry} from '@/lib/useQuoteExpiry';
import {loadSMPFDispenserWallets,signSMPFDispenserTransaction} from '@/lib/smpfDispenserWallet';
import {adCommerceRequest,uploadAdMedia,AD_MEDIA_ACCEPT} from '@/lib/adCommerceApi';
import {adPendingKey,campaignStateLabel,canEditAdCampaign,createAdPending,readAdPending,saveAdPending,hasAdPlacementPrice,assertAdCampaignTerms} from '@/lib/adCampaignState';
import {validateAdPurchaseQuote,validateSignedAdPurchase} from '../../../shared/ad-commerce-transaction.js';
import AdImageGuide,{AD_IMAGE_GUIDANCE} from './AdImageGuide';
import {adCampaignPlacements} from '../../../shared/ad-commerce-policy.js';
import {emptyAdCreative as emptyCreative,adCreativeFromCampaign,setAdCreativePlacement,setAdPlacementMedia,isAdCreativeComplete,adDraftInput,adCampaignPricing} from '@/lib/adCampaignCreative';

const short = value => value ? `${value.slice(0,6)}…${value.slice(-6)}` : '';
const sol = value => (Number(value||0)/1e9).toLocaleString(undefined,{maximumFractionDigits:9});
const date = value => value ? new Date(value).toLocaleDateString() : 'After approval';
const sameIdentity = (a,b) => a?.kind===b?.kind && a?.identityId===b?.identityId && a?.ownerId===b?.ownerId && a?.boundAddress===b?.boundAddress;
const inputClass = 'mt-2 w-full rounded-xl border border-slate-600 bg-slate-950 p-3 text-white placeholder:text-slate-500 disabled:opacity-60';

export function AdCampaignPanel({customerContext=null,embedded=false}) {
  return <SolanaWalletProvider localStorageKey="advertisingWalletName"><AdCampaignWorkspace customerContext={customerContext} embedded={embedded||!!customerContext}/></SolanaWalletProvider>;
}
export default AdCampaignPanel;

function AdCampaignWorkspace({customerContext,embedded}) {
  const {publicKey,connected,signTransaction}=useWallet();
  const [catalog,setCatalog]=useState(null),[actor,setActor]=useState(null),[campaigns,setCampaigns]=useState([]),[serverQuotes,setServerQuotes]=useState([]);
  const [creative,setCreative]=useState(emptyCreative),[selectedCampaign,setSelectedCampaign]=useState(null),[quote,setQuote]=useState(null);
  const [previewPlacement,setPreviewPlacement]=useState('');
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[message,setMessage]=useState(''),[error,setError]=useState('');
  const [mode,setMode]=useState('smpf'),[localContext,setLocalContext]=useState(null),[localAddress,setLocalAddress]=useState(''),[walletLoading,setWalletLoading]=useState(false),[walletError,setWalletError]=useState('');
  const [password,setPassword]=useState(''),[restore,setRestore]=useState(false),[pending,setPending]=useState(null),[trackingReady,setTrackingReady]=useState(false);
  const alive=useRef(true),epoch=useRef(0),accountEpoch=useRef(0),walletEpoch=useRef(0),session=useRef(null),sessionRequest=useRef(null),fileInputs=useRef({}),current=useRef(null);
  const buyer=mode==='smpf'?localAddress:(connected?publicKey?.toBase58()||'':'');
  const ownerKey=actor?.ownerKey||'';
  current.current={ownerKey,buyer,mode,customerContext};
  const {expired,secondsLeft}=useQuoteExpiry(quote?.expires_at);
  const isPaidRevision=selectedCampaign?.payment_status==='paid';
  const pricingSnapshot=quote||((isPaidRevision||['prepared','submitted'].includes(selectedCampaign?.status))?selectedCampaign:null);
  const pricing=adCampaignPricing(creative,catalog,pricingSnapshot);
  const quotedAmount=pricingSnapshot?.amount_duc;
  const estimate=pricing.totalUSD!==null?ducEstimate(pricing.totalUSD,catalog?.market):null;
  const previewCreative=creative.placements.find(item=>item.placement===previewPlacement)||creative.placements[0];
  const placementLabel=id=>catalog?.placements?.find(item=>item.id===id)?.label||id;
  const locked=busy||!!pending;
  const creativeLocked=locked||!!quote||!!selectedCampaign&&!canEditAdCampaign(selectedCampaign);

  useEffect(()=>{alive.current=true;return()=>{alive.current=false;epoch.current++;accountEpoch.current++;walletEpoch.current++;session.current=null;sessionRequest.current=null;};},[]);
  useEffect(()=>{epoch.current++;setQuote(null);setPassword('');setRestore(false);},[mode,buyer,ownerKey]);
  useEffect(()=>{if(expired)setPassword('');},[expired]);
  useEffect(()=>{setTrackingReady(false);setPending(null);if(!ownerKey)return;try{const saved=readAdPending(window.sessionStorage,ownerKey);setPending(saved);setTrackingReady(true);}catch(failure){setError(failure.message);}},[ownerKey]);

  const ensureSession=useCallback(async()=>{
    if(!customerContext)return null;
    if(session.current?.token&&session.current.expires>Date.now()+15000)return session.current.token;
    if(sessionRequest.current)return sessionRequest.current;
    const context=customerContext,request=accountEpoch.current;
    const promise=(async()=>{
      const {data}=await openTILL.functions.invoke('manageCustomerPortal',{action:'advertising_session',customer_id:context.customerId,pin:context.sessionPin});
      if(!alive.current||request!==accountEpoch.current)throw Error('Your session changed. Reopen advertising from your account.');
      if(!data?.ad_session||!Number.isFinite(Date.parse(data.expires_at))||Date.parse(data.expires_at)<=Date.now())throw Error('Sign in to your customer portal again to manage advertising.');
      session.current={token:data.ad_session,expires:Date.parse(data.expires_at)};
      return data.ad_session;
    })();
    sessionRequest.current=promise;
    try{return await promise;}finally{if(sessionRequest.current===promise)sessionRequest.current=null;}
  },[customerContext?.customerId,customerContext?.customerKey,customerContext?.sessionPin,customerContext?.walletAddress]);
  const api=useCallback(async(path,body)=>{
    const scope=accountEpoch.current;
    try{return await adCommerceRequest(path,body,{customerSession:await ensureSession()});}
    catch(failure){
      if(!customerContext||failure.status!==401||scope!==accountEpoch.current)throw failure;
      session.current=null;
      return adCommerceRequest(path,body,{customerSession:await ensureSession()});
    }
  },[ensureSession,!!customerContext]);

  const refresh=useCallback(async({initial=false}={})=>{
    const request=accountEpoch.current;if(initial)setLoading(true);
    try{
      const [available,mine]=await Promise.all([adCommerceRequest('/api/ads/catalog'),api('/api/ads/mine',{})]);
      if(!alive.current||request!==accountEpoch.current)return;
      if(!mine.actor?.ownerKey)throw Error('Your advertising account could not be verified. Sign in again.');
      setCatalog(available);setActor(mine.actor);setCampaigns(mine.campaigns||[]);setServerQuotes(mine.quotes||[]);
    }catch(failure){if(alive.current&&request===accountEpoch.current){setError(failure.message);if([401,403].includes(failure.status)){setActor(null);setCampaigns([]);setServerQuotes([]);setQuote(null);setPassword('');}}}
    finally{if(alive.current&&initial)setLoading(false);}
  },[api]);
  useEffect(()=>{
    epoch.current++;accountEpoch.current++;session.current=null;sessionRequest.current=null;setActor(null);setCampaigns([]);setServerQuotes([]);setCreative(emptyCreative());setSelectedCampaign(null);setQuote(null);setPassword('');setRestore(false);setError('');
    refresh({initial:true});
    const timer=setInterval(()=>refresh(),30000);return()=>clearInterval(timer);
  },[refresh]);

  const loadWallets=useCallback(async()=>{
    const request=++walletEpoch.current;setWalletLoading(true);setWalletError('');
    try{
      if(customerContext&&!customerContext.walletAddress)throw Error('Open your SMPF wallet first to load its address, or choose External wallet.');
      const context=await loadSMPFDispenserWallets(customerContext);
      if(!alive.current||request!==walletEpoch.current)return;
      setLocalContext(context);setLocalAddress(previous=>context.wallets.some(item=>item.address===previous)?previous:(context.boundAddress?context.wallets.find(item=>item.address===context.boundAddress)?.address||'':context.wallets[0]?.address||''));
    }catch(failure){if(alive.current&&request===walletEpoch.current){setWalletError(failure.message);setLocalContext(null);setLocalAddress('');}}
    finally{if(alive.current&&request===walletEpoch.current)setWalletLoading(false);}
  },[customerContext?.customerId,customerContext?.customerKey,customerContext?.sessionPin,customerContext?.walletAddress]);
  useEffect(()=>{if(mode==='smpf')loadWallets();return()=>{walletEpoch.current++;};},[mode,loadWallets]);

  function updateCreative(field,value){setCreative(previous=>({...previous,[field]:value}));setQuote(null);setPassword('');}
  function updatePlacement(placement,selected){
    if(creativeLocked||isPaidRevision)return;
    epoch.current++;setCreative(previous=>setAdCreativePlacement(previous,placement,selected));setQuote(null);setPassword('');
    if(selected)setPreviewPlacement(placement);
  }
  function reuseMedia(placement,sourcePlacement){
    if(creativeLocked)return;
    const media=creative.placements.find(item=>item.placement===sourcePlacement&&item.media_id);
    if(!media)return;
    setCreative(previous=>setAdPlacementMedia(previous,placement,media));setPreviewPlacement(placement);setQuote(null);setPassword('');
  }
  function editCampaign(campaign){
    epoch.current++;setQuote(null);setPassword('');setMessage('');setError('');setSelectedCampaign(campaign);
    setCreative(adCreativeFromCampaign(campaign));setPreviewPlacement(adCampaignPlacements(campaign)[0]?.placement||'');
  }
  function newCampaign(){epoch.current++;setCreative(emptyCreative());setPreviewPlacement('');setSelectedCampaign(null);setQuote(null);setPassword('');setError('');setMessage('');}
  async function chooseMedia(event,placement){
    const file=event.target.files?.[0];event.target.value='';if(!file||creativeLocked)return;
    const request=epoch.current,key=ownerKey;setBusy(true);setError('');setMessage(`Uploading media for ${placementLabel(placement)}…`);
    try{
      const media=await uploadAdMedia(file,{customerSession:await ensureSession()});
      if(!alive.current||request!==epoch.current||current.current.ownerKey!==key)return;
      if(!media.success||!media.id||!media.url||!['image','video'].includes(media.type))throw Error('The uploaded media could not be verified.');
      setCreative(previous=>setAdPlacementMedia(previous,placement,{media_id:media.id,content_url:media.url,type:media.type}));setPreviewPlacement(placement);setQuote(null);setMessage(`Media uploaded for ${placementLabel(placement)}. Add media for every selected placement, then save your campaign.`);
    }catch(failure){if(alive.current&&request===epoch.current){setError(failure.message);setMessage('');}}
    finally{if(alive.current)setBusy(false);}
  }
  async function saveDraft(){
    const result=await api('/api/ads/draft',adDraftInput(creative));
    if(!result.campaign?.id)throw Error('The campaign could not be saved.');
    return result.campaign;
  }
  async function save(){
    const request=epoch.current;setBusy(true);setError('');setMessage('');
    try{const campaign=await saveDraft();if(!alive.current||request!==epoch.current)return;setCreative(adCreativeFromCampaign(campaign));setSelectedCampaign(campaign);setMessage(campaign.payment_status==='paid'?'Revisions submitted for admin approval. Your payment is retained.':'Draft saved. Review DUC here or check Your campaigns for other payment options.');await refresh();}
    catch(failure){if(alive.current&&request===epoch.current)setError(failure.message);}finally{if(alive.current)setBusy(false);}
  }
  async function preparePayment(){
    if(!buyer||locked||!trackingReady)return;
    const request=epoch.current,input={...current.current};setBusy(true);setError('');setMessage('Preparing your campaign payment…');setQuote(null);setPassword('');
    try{
      if(selectedCampaign?.active_quote_id&&['prepared','submitted'].includes(selectedCampaign.status)){
        await checkPayment({campaignId:selectedCampaign.id,quoteId:selectedCampaign.active_quote_id});
        return;
      }
      if(input.mode==='smpf'){
        const fresh=await loadSMPFDispenserWallets(customerContext);
        if(!sameIdentity(fresh,localContext)||!fresh.wallets.some(item=>item.address===input.buyer))throw Error('Your account or wallet changed. Refresh your wallet selection.');
      }
      const campaign=await saveDraft();
      if(!alive.current||request!==epoch.current||current.current.ownerKey!==input.ownerKey)return;
      setCreative(adCreativeFromCampaign(campaign));setSelectedCampaign(campaign);
      const result=await api(`/api/ads/${encodeURIComponent(campaign.id)}/quote`,{wallet:input.buyer});
      if(!alive.current||request!==epoch.current||current.current.buyer!==input.buyer||current.current.ownerKey!==input.ownerKey)return;
      if(result.quote?.campaign_id!==campaign.id)throw Error('The quote belongs to a different campaign. Refresh and try again.');
      validateAdPurchaseQuote(result.quote,{buyer:input.buyer,config:catalog.config});
      assertAdCampaignTerms(result.quote,result.campaign);
      setQuote({...result.quote,walletMode:input.mode,ownerKey:input.ownerKey,configSnapshot:catalog.config,campaignSnapshot:result.campaign});setSelectedCampaign(result.campaign);setMessage('Review all selected placements, prices and the combined payment below. Your ad remains hidden until admin approval.');await refresh();
    }catch(failure){if(alive.current&&request===epoch.current)setError(failure.message);}finally{if(alive.current)setBusy(false);}
  }
  async function openRestore(){
    const request=epoch.current;setBusy(true);setWalletError('');
    try{const fresh=await loadSMPFDispenserWallets(customerContext);if(!alive.current||request!==epoch.current)return;if(!sameIdentity(fresh,localContext))throw Error('Your account changed. Refresh the wallet selection.');setLocalContext(fresh);setRestore(true);}
    catch(failure){if(alive.current&&request===epoch.current)setWalletError(failure.message);}finally{if(alive.current)setBusy(false);}
  }
  async function checkPayment(record){
    const request=epoch.current,key=ownerKey;
    const isCurrent=()=>alive.current&&request===epoch.current&&current.current.ownerKey===key;
    try{
      const result=await api(`/api/ads/${encodeURIComponent(record.campaignId)}/check`,{quote_id:record.quoteId,...(record.transaction?{transaction:record.transaction}:{})});
      if(!isCurrent())return;
      if(['paid','failed','expired'].includes(result.quote?.status)){
        const tracked=readAdPending(window.sessionStorage,key);
        if(tracked?.quoteId===record.quoteId){window.sessionStorage.removeItem(adPendingKey(key));setPending(previous=>previous?.quoteId===record.quoteId?null:previous);}
        setQuote(previous=>previous?.id===record.quoteId?null:previous);setPassword('');
        setMessage(result.quote.status==='paid'?'Payment verified. Your ad is awaiting final admin approval.':result.quote.status==='failed'?'The payment failed on Solana. Request a fresh quote.':'The previous payment expired without settling. Request a fresh quote.');
      }else setMessage('This payment has not reached a final result. Check again before making another payment.');
      setSelectedCampaign(previous=>previous?.id===result.campaign?.id?result.campaign:previous);await refresh();
    }catch(failure){if(isCurrent())setError(failure.message);}
  }
  function resumeQuote(campaign,savedQuote){
    setError('');
    try{
      if(pending)throw Error('Check your pending payment before reviewing another quote.');
      if(savedQuote.campaign_id!==campaign.id)throw Error('The quote does not belong to this campaign.');
      validateAdPurchaseQuote(savedQuote,{buyer,config:catalog.config});
      assertAdCampaignTerms(savedQuote,campaign);
      editCampaign(campaign);
      setQuote({...savedQuote,walletMode:mode,ownerKey,configSnapshot:catalog.config,campaignSnapshot:campaign});
      setMessage('Review this existing quote. It has not been paid yet.');
    }catch(failure){setError(failure.message);}
  }
  async function verifyPaymentActor(expectedOwner){
    const mine=await api('/api/ads/mine',{});
    if(!expectedOwner||mine.actor?.ownerKey!==expectedOwner)throw Error('Your advertising account changed. Refresh before approving a payment.');
  }
  async function pay(){
    if(!quote||expired||locked||!trackingReady)return;
    const request=epoch.current,input={...current.current},reviewed=quote;setBusy(true);setError('');setMessage('Approve the reviewed DUC payment in your wallet.');
    try{
      if(input.ownerKey!==reviewed.ownerKey||input.buyer!==reviewed.buyer||input.mode!==reviewed.walletMode)throw Error('Your account or wallet changed. Request a new quote.');
      await verifyPaymentActor(input.ownerKey);
      if(!alive.current||request!==epoch.current||current.current.ownerKey!==input.ownerKey||current.current.buyer!==input.buyer)throw Error('Your account or wallet changed. The payment was not submitted.');
      validateAdPurchaseQuote(reviewed,{buyer:input.buyer,config:reviewed.configSnapshot});
      assertAdCampaignTerms(reviewed,reviewed.campaignSnapshot);
      const transaction=Transaction.from(Buffer.from(reviewed.transaction,'base64'));
      const signed=input.mode==='smpf'?await signSMPFDispenserTransaction({transaction,address:input.buyer,password,context:localContext,customerContext}):await signTransaction(transaction);
      await verifyPaymentActor(input.ownerKey);
      if(!alive.current||request!==epoch.current||current.current.ownerKey!==input.ownerKey||current.current.buyer!==input.buyer)throw Error('Your account or wallet changed. The payment was not submitted.');
      validateAdPurchaseQuote(reviewed,{buyer:input.buyer,config:reviewed.configSnapshot});assertAdCampaignTerms(reviewed,reviewed.campaignSnapshot);validateSignedAdPurchase(signed,reviewed);
      const record=createAdPending(reviewed,signed,input.ownerKey);
      saveAdPending(window.sessionStorage,record);setPending(record);setQuote(null);setPassword('');
      try{await api(`/api/ads/${encodeURIComponent(record.campaignId)}/submit`,{quote_id:record.quoteId,transaction:record.transaction});}
      catch(failure){if(alive.current&&request===epoch.current&&current.current.ownerKey===input.ownerKey)setError(`${failure.message} Use “Check payment” before paying again.`);return;}
      if(!alive.current||request!==epoch.current||current.current.ownerKey!==input.ownerKey)return;
      await checkPayment(record);
    }catch(failure){if(alive.current&&request===epoch.current)setError(failure.message);}finally{if(alive.current){setBusy(false);setPassword('');}}
  }

  return <main className={`${embedded?'p-1':'min-h-screen px-4 py-10 sm:px-6'} bg-slate-950 text-white`}><div className="mx-auto max-w-6xl space-y-8">
    {!embedded&&<a href="/" className="inline-flex items-center gap-2 text-sm text-indigo-200"><ArrowLeft className="h-4 w-4"/>Back to openTILL</a>}
    <header className={`relative overflow-hidden rounded-3xl border border-indigo-400/25 bg-gradient-to-br from-indigo-950 via-slate-900 to-slate-950 ${embedded?'p-5':'p-6 sm:p-9'}`}>
      <div className="flex items-center gap-3 text-sm font-bold uppercase tracking-widest text-indigo-200"><Megaphone className="h-5 w-5"/>openTILL advertising</div>
      <h1 className="mt-4 max-w-3xl text-3xl font-black leading-tight sm:text-4xl">Put your business in front of the openTILL community.</h1> <QuickGuide topic="advertise" />
      <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-300">Choose one or more placements, upload media for each and pay once for the campaign. Every ad receives a final admin review before it goes live.</p>
      <div className="mt-6 grid gap-3 text-sm sm:grid-cols-3">{[['1','Create your ad'],['2','Choose placements & pay once'],['3','Admin approves · campaign starts']].map(([number,label])=><div key={number} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-500/30 font-bold text-indigo-100">{number}</span>{label}</div>)}</div>
    </header>
    <AdImageGuide/>
    {loading?<p role="status" className="flex items-center gap-2"><Loader2 className="h-5 w-5 animate-spin"/>Loading advertising options…</p>:!actor?<section className="rounded-2xl border border-slate-700 p-6"><h2 className="text-xl font-bold">Sign in to advertise</h2><p className="mt-2 text-slate-300">Advertising is available to merchants, ambassadors, builders and customers.</p>{!embedded&&<a href={authHref('/Login')} className="mt-4 inline-block rounded-xl bg-indigo-600 px-5 py-3 font-bold text-white">Sign in to openTILL</a>}<Button onClick={()=>refresh({initial:true})} variant="outline" className="ml-3 mt-4 border-slate-600 bg-transparent">Try again</Button></section>:<>
      {pending&&<section className="space-y-3 rounded-2xl border border-amber-400/40 bg-amber-950/20 p-5"><h2 className="font-bold text-amber-100">Check your previous ad payment</h2><p className="text-sm text-slate-300">A signed payment is waiting for verification. Keep this record until its final result is known.</p><a className="break-all text-sm text-indigo-200 underline" href={`https://explorer.solana.com/tx/${pending.signature}`} target="_blank" rel="noreferrer">View transaction on Solana</a><Button disabled={busy} onClick={async()=>{setBusy(true);try{await checkPayment(pending);}finally{if(alive.current)setBusy(false);}}} className="bg-indigo-600 hover:bg-indigo-500">Check payment</Button></section>}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <section className="min-w-0 space-y-5 rounded-2xl border border-slate-700 bg-slate-900/80 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-bold">{creative.id?'Edit your campaign':'Create your campaign'}</h2>{creative.id&&<Button disabled={locked} variant="ghost" onClick={newCampaign}>New campaign</Button>}</div>
          {selectedCampaign?.review_note&&<p className="rounded-xl border border-amber-400/30 bg-amber-950/20 p-3 text-sm text-amber-100"><strong>Admin feedback:</strong> {selectedCampaign.review_note}</p>}
          {isPaidRevision&&<p className="text-sm text-indigo-200">Update the creative for review. Your paid placements, prices and durations stay the same.</p>}
          <label className="block text-sm font-semibold">Campaign title<input maxLength={120} value={creative.title} disabled={creativeLocked} onChange={event=>updateCreative('title',event.target.value)} className={inputClass} placeholder="A short, clear name for your offer"/></label>
          <label className="block text-sm font-semibold">Destination link <span className="font-normal text-slate-400">(optional)</span><input type="url" maxLength={2000} value={creative.link_url} disabled={creativeLocked} onChange={event=>updateCreative('link_url',event.target.value)} className={inputClass} placeholder="https://your-business.com/offer"/></label>
          <fieldset disabled={creativeLocked||isPaidRevision} className="space-y-3">
            <legend className="mb-2 text-sm font-semibold">Where should this campaign appear?</legend>
            <p className="pb-1 text-sm text-slate-300">Select every placement you want. Each has its own media, price and campaign length.</p>
            {catalog?.placements?.map(placement=>{
              const selected=creative.placements.some(item=>item.placement===placement.id);
              return <label key={placement.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 ${selected?'border-indigo-300 bg-indigo-600/20':'border-slate-700 bg-slate-950/60'}`}>
                <input type="checkbox" name="ad-placements" value={placement.id} checked={selected} onChange={event=>updatePlacement(placement.id,event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-indigo-400"/>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{placement.label}</span>
                  <span className="mt-1 block text-sm leading-relaxed text-slate-300">{placement.description}</span>
                  <span className="mt-2 block text-sm font-semibold text-indigo-100">Recommended image: {AD_IMAGE_GUIDANCE[placement.id]?.size||'2400 × 800'} px · 3:1</span>
                  <span className="mt-2 block text-sm text-indigo-200">{placement.enabled&&hasAdPlacementPrice(placement)?`${formatUSD(placement.usd_price)} · ${placement.duration_days} days after approval`:'Purchases unavailable · you can prepare a draft'}</span>
                </span>
              </label>;
            })}
          </fieldset>
          <div className="space-y-4">
            <div><h3 className="font-bold">Media for each placement</h3><p className="mt-1 text-sm leading-relaxed text-slate-300">Upload a different image or video for each location, or reuse an upload from another selected placement.</p></div>
            {!creative.placements.length&&<p className="rounded-xl border border-dashed border-slate-600 p-4 text-sm text-slate-400">Select a placement above to add its media.</p>}
            {creative.placements.map(item=>{
              const label=placementLabel(item.placement),guide=AD_IMAGE_GUIDANCE[item.placement];
              const reusable=creative.placements.filter(other=>other.placement!==item.placement&&other.media_id);
              const guideId=`ad-upload-image-guidance-${item.placement}`;
              return <section key={item.placement} aria-label={`${label} media`} className="min-w-0 space-y-3 rounded-xl border border-slate-600 bg-slate-950/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-bold">{label}</h4><span className={`text-xs font-semibold ${item.media_id?'text-emerald-300':'text-amber-200'}`}>{item.media_id?'Media ready':'Upload required'}</span></div>
                <p id={guideId} className="text-sm leading-relaxed text-indigo-100"><strong>{guide?.size||'2400 × 800'} px (3:1).</strong> {guide?.tip}</p>
                <input ref={element=>{fileInputs.current[item.placement]=element;}} type="file" accept={AD_MEDIA_ACCEPT} aria-label={`${label} image or video`} aria-describedby={guideId} className="sr-only" tabIndex={-1} onChange={event=>chooseMedia(event,item.placement)} disabled={creativeLocked}/>
                <Button type="button" disabled={creativeLocked} onClick={()=>fileInputs.current[item.placement]?.click()} aria-label={`${item.media_id?'Replace':'Upload'} media for ${label}`} aria-describedby={guideId} variant="outline" className="min-h-12 w-full whitespace-normal border-indigo-400/40 bg-indigo-950/30 text-indigo-100 hover:bg-indigo-900"><ImagePlus className="mr-2 h-5 w-5 shrink-0"/>{item.media_id?'Replace media':'Upload image or video'}</Button>
                {reusable.length>0&&<label className="block text-sm font-medium text-slate-300">Reuse an existing upload<select aria-label={`Reuse uploaded media for ${label}`} value="" disabled={creativeLocked} onChange={event=>reuseMedia(item.placement,event.target.value)} className={inputClass}><option value="">Choose a placement’s media…</option>{reusable.map(other=><option key={other.placement} value={other.placement}>{placementLabel(other.placement)}</option>)}</select></label>}
                {item.content_url&&<div className="flex w-full min-w-0 max-w-full aspect-[3/1] items-center justify-center overflow-hidden rounded-lg bg-slate-950">{item.type==='video'?<video key={item.content_url} controls muted playsInline preload="metadata" src={item.content_url} aria-label={`${label} media preview`} className="h-full w-full object-contain"/>:<img src={item.content_url} alt={`${label}: ${creative.title||'advertisement preview'}`} className="h-full w-full object-contain"/>}</div>}
              </section>;
            })}
            <p className="text-xs leading-relaxed text-slate-400">PNG, JPEG, WebP, GIF, MP4, WebM or OGG · up to 10 MB per upload. Video plays muted. Admin reviews the media for every selected placement.</p>
          </div>
          {!quote&&(!selectedCampaign||canEditAdCampaign(selectedCampaign))&&<Button onClick={save} disabled={locked||!isAdCreativeComplete(creative)} variant="outline" className="min-h-12 w-full border-slate-500 bg-transparent text-white hover:bg-slate-800">{busy?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:null}{isPaidRevision?'Submit revisions for approval':'Save draft'}</Button>}
        </section>
        <aside className="min-w-0 space-y-5">
          <section className="space-y-4 rounded-2xl border border-slate-700 bg-slate-900/80 p-5">
            <h2 className="text-lg font-bold">Creative preview</h2>
            <p className="text-sm leading-relaxed text-slate-300">3:1 banner area · your whole image fits without cropping. Display size varies by device.</p>
            {creative.placements.length>0&&<div className="flex flex-wrap gap-2" role="group" aria-label="Preview placement">{creative.placements.map(item=><button key={item.placement} type="button" aria-pressed={previewCreative?.placement===item.placement} onClick={()=>setPreviewPlacement(item.placement)} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${previewCreative?.placement===item.placement?'border-indigo-300 bg-indigo-600 text-white':'border-slate-600 bg-slate-950 text-slate-200'}`}>{placementLabel(item.placement)}</button>)}</div>}
            <div className={`flex w-full min-w-0 max-w-full aspect-[3/1] ${previewCreative?.placement==='wallet'?'min-h-[160px]':'min-h-[140px]'} items-center justify-center overflow-hidden rounded-xl border border-slate-700 bg-slate-950 sm:min-h-[200px]`}>
              {previewCreative?.content_url?previewCreative.type==='video'?<video key={previewCreative.content_url} controls muted playsInline preload="metadata" src={previewCreative.content_url} className="h-full w-full object-contain"/>:<img src={previewCreative.content_url} alt={`${placementLabel(previewCreative.placement)}: ${creative.title||'advertisement preview'}`} className="h-full w-full object-contain"/>:<div className="px-5 text-center text-slate-400"><ImagePlus className="mx-auto mb-3 h-9 w-9"/><p className="text-sm">{previewCreative?`Upload media for ${placementLabel(previewCreative.placement)}.`:'Select placements and upload their media.'}</p></div>}
            </div>
            <p className="break-words font-semibold">{creative.title||'Your campaign title'}</p><p className="break-all text-xs text-slate-400">{creative.link_url||'No destination link'}</p>
          </section>
          {!isPaidRevision&&<section className="space-y-4 rounded-2xl border border-indigo-400/30 bg-indigo-950/20 p-5">
            <h2 className="flex items-center gap-2 text-lg font-bold"><img src={DUC_LOGO_URL} alt="DUC" className="h-7 w-7"/>Pay for selected placements</h2>
            {pricing.rows.length?<div className="space-y-3" aria-label="Selected placement prices">{pricing.rows.map(row=><div key={row.placement} className="flex flex-wrap items-start justify-between gap-2 border-b border-indigo-300/15 pb-3 text-sm"><div><p className="font-semibold">{row.label}</p><p className="mt-1 text-slate-300">{Number.isInteger(row.duration_days)?`${row.duration_days} days after approval`:'Campaign length not set'}</p></div><span className="font-semibold text-indigo-100">{row.amountCents!==null?formatUSD(row.usd_amount):'Price not set'}</span></div>)}</div>:<p className="text-sm text-slate-300">Select one or more placements to see your total.</p>}
            {pricing.rows.length>0&&<div><p className="text-sm font-semibold text-slate-300">Combined total · one payment</p><p className="mt-1 break-words text-2xl font-bold">{pricing.totalUSD===null?'Pricing not set':quotedAmount?`${formatDUC(quotedAmount)} DUC`:estimate!==null?`${formatDUC(estimate)} DUC`:'DUC quote unavailable'}<span className="mt-1 block text-sm font-normal text-slate-300">{pricing.totalUSD===null?'Super Admin must set a price for every selected placement.':`${formatUSD(pricing.totalUSD)} USD · ${quote?'your reviewed quote':pricingSnapshot?'saved payment terms':'estimated at the latest available CoinGecko rate'}`}</span></p>{!pricing.purchasable&&!quote&&<p className="mt-2 text-sm text-amber-200">{pricing.limitExceeded?'The combined price exceeds $999,999.99. Select fewer placements or contact support.':'One or more selected placements is not open for purchase. You can save the draft, or remove unavailable placements to continue.'}</p>}</div>}
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Ad payment wallet">{[['smpf','SMPF wallet'],['external','External wallet']].map(([value,label])=><button key={value} type="button" disabled={locked} aria-pressed={mode===value} onClick={()=>setMode(value)} className={`min-h-12 rounded-xl border px-3 py-2 text-sm font-bold disabled:opacity-50 ${mode===value?'border-indigo-300 bg-indigo-600 text-white':'border-slate-600 bg-slate-950 text-slate-200'}`}>{label}</button>)}</div>
            {mode==='external'?<WalletMultiButton className="!w-full !justify-center" disabled={locked}/>:<div className="space-y-3">
              {walletLoading?<p className="flex items-center gap-2 text-sm text-slate-300"><Loader2 className="h-4 w-4 animate-spin"/>Finding your wallet…</p>:walletError?<p className="text-sm text-amber-200">{walletError} <button type="button" onClick={loadWallets} className="underline">Retry</button></p>:<>
                {localContext?.wallets.length>0&&<label className="block text-sm font-medium">Saved SMPF wallet<select value={localAddress} onChange={event=>setLocalAddress(event.target.value)} disabled={locked} className={inputClass}>{!localAddress&&<option value="" disabled>Select a saved wallet or restore below</option>}{localContext.wallets.map(wallet=><option key={wallet.address} value={wallet.address}>{short(wallet.address)}</option>)}</select></label>}
                {localContext&&(!localContext.wallets.length||localContext.boundAddress&&!localContext.wallets.some(wallet=>wallet.address===localContext.boundAddress))&&<><p className="break-all text-xs text-amber-200">Restore your linked wallet on this device: {localContext.boundAddress||'no wallet is saved here yet'}</p><Button onClick={openRestore} disabled={locked} variant="outline" className="border-indigo-400/40 bg-transparent text-white">Restore SMPF wallet</Button></>}
                {restore&&localContext&&<RestoreWallet expectedAddress={localContext.boundAddress||customerContext?.walletAddress} userId={localContext.ownerId} onBack={()=>setRestore(false)} onDone={()=>{setRestore(false);loadWallets();}}/>}
              </>}
            </div>}
            {buyer&&<p className="break-all font-mono text-xs text-slate-400">Payment wallet: {buyer}</p>}
            {quote&&<div className="space-y-2 rounded-xl border border-indigo-300/30 bg-slate-950 p-4 text-sm"><h3 className="font-bold text-indigo-200">Review your combined payment</h3><ul className="space-y-1 text-slate-300">{adCampaignPlacements(quote).map(item=><li key={item.placement}>{placementLabel(item.placement)} · {formatUSD(item.usd_amount)} · {item.duration_days} days</li>)}</ul><p><strong>{quote.amount_duc} DUC</strong> · {formatUSD(quote.usd_amount)} USD</p><p className="break-all">Vault: <span className="font-mono text-xs">{quote.vault}</span></p><p>Network fee: {sol(quote.network_fee_lamports)} SOL</p><p>Token-account rent: {sol(quote.ata_rent_lamports)} SOL</p><p>Maximum SOL cost: {sol(quote.max_sol_cost_lamports)} SOL</p>{Number(quote.transfer_fee_raw)>0&&<p className="text-xs text-slate-400">DUC token transfer fees are included in the DUC amount shown.</p>}<p className={expired?'text-amber-200':'text-slate-400'}>{expired?'Quote expired. Request a new quote.':`Quote expires in ${Math.floor(secondsLeft/60)}:${String(secondsLeft%60).padStart(2,'0')}.`}</p>{mode==='smpf'&&!expired&&<label className="block pt-2 font-medium">SMPF wallet password<input type="password" autoComplete="off" value={password} onChange={event=>setPassword(event.target.value)} disabled={locked} className={inputClass} placeholder="Approve locally on this device"/></label>}</div>}
            {quote&&!expired?<Button onClick={pay} disabled={locked||!trackingReady||mode==='smpf'&&!password||mode==='external'&&!signTransaction} className="min-h-12 w-full bg-emerald-700 text-white hover:bg-emerald-600">{busy?<Loader2 className="mr-2 h-4 w-4 animate-spin"/>:<Wallet className="mr-2 h-4 w-4"/>}Approve {quote.amount_duc} DUC payment</Button>:<Button onClick={preparePayment} disabled={locked||!trackingReady||!buyer||walletLoading&&mode==='smpf'||!pricing.purchasable||!catalog?.config?.enabled||!isAdCreativeComplete(creative)} className="min-h-12 w-full bg-indigo-600 text-white hover:bg-indigo-500">{busy&&<Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{quote?'Get a fresh DUC quote':'Review DUC payment'}</Button>}
            {quote&&!locked&&<Button variant="ghost" className="w-full text-slate-300" onClick={async()=>{setBusy(true);try{await checkPayment({campaignId:quote.campaign_id,quoteId:quote.id});}finally{if(alive.current)setBusy(false);}}}>Check quote status</Button>}
            <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-300"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300"/>Payment covers every selected placement. Admin must approve all media before your campaign starts. Each placement runs for its purchased duration. For DUC payments, your wallet needs DUC and SOL for fees.</p>
          </section>}
        </aside>
      </div>
      <section className="space-y-4 rounded-2xl border border-slate-700 bg-slate-900/60 p-5 sm:p-6"><div className="flex items-center justify-between gap-3"><h2 className="text-xl font-bold">Your campaigns</h2><Button onClick={()=>refresh()} disabled={busy} variant="ghost" className="text-indigo-200"><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button></div>{campaigns.length?campaigns.map(campaign=>{const activeQuote=serverQuotes.find(item=>item.id===campaign.active_quote_id||item.campaign_id===campaign.id);return <article key={campaign.id} className="flex flex-col gap-4 rounded-xl border border-slate-700 bg-slate-950/60 p-4 sm:flex-row sm:items-start"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold">{campaign.title}</h3><span className={`rounded-full px-3 py-1 text-xs font-semibold ${campaign.status==='approved'?'bg-emerald-900/50 text-emerald-200':campaign.status==='changes_requested'?'bg-amber-900/40 text-amber-200':'bg-indigo-900/40 text-indigo-200'}`}>{campaignStateLabel(campaign.status)}</span></div><ul className="mt-2 space-y-2 text-sm text-slate-300">{adCampaignPlacements(campaign).map(item=><li key={item.placement}><span className="font-medium">{placementLabel(item.placement)}</span> · {item.duration_days||catalog?.placements?.find(rate=>rate.id===item.placement)?.duration_days||30} days{item.usd_amount&&<> · {formatUSD(item.usd_amount)}</>}{item.schedule_start&&<span className="mt-1 block text-xs text-slate-400">{date(item.schedule_start)} – {date(item.schedule_end)}</span>}</li>)}</ul>{['draft','site_pending'].includes(campaign.status)&&<SiteCommerceCheckout key={campaign.id+campaign.revision+campaign.status} kind="ad" details={{campaign_id:campaign.id,revision:campaign.revision}} api={api} existing={campaign.status==='site_pending'} disabled={locked||!!quote} onPending={()=>{if(campaign.status==='draft')refresh();}} onExpired={()=>refresh()} onPaid={()=>{setMessage('Card payment verified. Your campaign is awaiting admin approval.');if(selectedCampaign?.id===campaign.id)setSelectedCampaign(null);refresh();}}/>}{['stripe_site','moonpay_site'].includes(campaign.payment_provider)&&<p className="mt-2 text-sm text-emerald-300">Paid with {campaign.payment_provider==='stripe_site'?'Stripe':'MoonPay'} · {formatUSD(campaign.usd_amount)}</p>}{campaign.review_note&&<p className="mt-2 text-sm text-amber-200">Admin: {campaign.review_note}</p>}{campaign.amount_duc&&<p className="mt-2 text-xs text-slate-400">{campaign.amount_duc} DUC · {formatUSD(campaign.usd_amount)}</p>}</div><div className="flex shrink-0 flex-wrap gap-2">{canEditAdCampaign(campaign)&&<Button onClick={()=>editCampaign(campaign)} disabled={locked} variant="outline" className="border-slate-600 bg-transparent text-white">{campaign.status==='changes_requested'?'Make revisions':'Edit draft'}</Button>}{activeQuote?.status==='prepared'&&Date.parse(activeQuote.expires_at)>Date.now()&&<Button onClick={()=>resumeQuote(campaign,activeQuote)} disabled={locked||!buyer} className="bg-emerald-800">Review quote</Button>}{activeQuote&&['prepared','submitted'].includes(activeQuote.status)&&<Button onClick={async()=>{setBusy(true);setError('');try{await checkPayment({campaignId:campaign.id,quoteId:activeQuote.id});}finally{if(alive.current)setBusy(false);}}} disabled={busy} className="bg-indigo-700"><Clock3 className="mr-2 h-4 w-4"/>Check payment</Button>}{campaign.status==='approved'&&<span className="flex items-center gap-1 text-sm text-emerald-300"><CheckCircle2 className="h-4 w-4"/>Admin approved</span>}</div></article>;}):<p className="py-4 text-sm text-slate-400">Your saved campaigns and approval updates will appear here.</p>}</section>
    </>}
    {(error||message)&&<div role="status" className={`sticky bottom-4 rounded-xl border p-4 text-sm shadow-xl ${error?'border-amber-500/50 bg-slate-900 text-amber-100':'border-indigo-400/40 bg-slate-900 text-indigo-100'}`}>{error||message}</div>}
  </div></main>;
}
