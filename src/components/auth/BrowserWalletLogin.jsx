import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {openTILL} from '@/api/openTILLClient';
import {walletEntryTarget} from '@/lib/canonicalAuth';
import MainAuthRedirect from './MainAuthRedirect';
import {browserWallet,prepareBrowserLogin,approveBrowserLogin,walletError,authenticatePhantomPopup} from '@/lib/browserWalletLogin';

export default function BrowserWalletLogin(props) {
 const target=walletEntryTarget('login',props.invitation);
 return target?<MainAuthRedirect target={target}/>:<BrowserWalletForm {...props}/>;
}
function BrowserWalletForm({invitation,terms,onSuccess,onBusyChange,onSeeker,disabled=false}) {
 const [prepared,setPrepared]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const active=useRef(true),inFlight=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 useEffect(()=>{
  const provider=prepared?.provider;if(!provider)return;
  const changed=()=>{setPrepared(null);setError('Wallet connection changed. Connect again.');};
  provider.on?.('accountChanged',changed);provider.on?.('disconnect',changed);
  return()=>{provider.removeListener?.('accountChanged',changed);provider.removeListener?.('disconnect',changed);};
 },[prepared?.provider]);
 const run=async action=>{
  if(inFlight.current)return;if(invitation&&!terms.ready){setError('Review and accept the terms before activating your account.');return;}
  inFlight.current=true;setBusy(true);onBusyChange?.(true);setError('');
  try{await action();}catch(e){if(active.current){setPrepared(null);setError(walletError(e));}}
  finally{inFlight.current=false;if(active.current){setBusy(false);onBusyChange?.(false);}}
 };
 const connect=name=>{
  const injected=name==='Phantom'?window.phantom?.solana||(window.solana?.isPhantom?window.solana:null):window.solflare;
  if(!injected&&/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)){
   const base=name==='Phantom'?'https://phantom.app/ul/browse/':'https://solflare.com/ul/v1/browse/';
   window.location.assign(base+encodeURIComponent(window.location.href)+'?ref='+encodeURIComponent(window.location.origin));
   return;
  }
  return run(async()=>{
  if(name==='Phantom'){
   const result=await authenticatePhantomPopup({createChallenge:openTILL.auth.createWalletChallenge,verifyChallenge:openTILL.auth.verifyWalletChallenge,purpose:invitation?'activate':'login',invitation,termsAcceptance:terms.acceptance});
   if(active.current)onSuccess(result.user);return;
  }
  setPrepared(null);
  const challenge=await prepareBrowserLogin({provider:browserWallet(window,name),createChallenge:openTILL.auth.createWalletChallenge,purpose:invitation?'activate':'login',invitation,termsAcceptance:terms.acceptance});
  if(active.current)setPrepared({...challenge,name});
 });};
 return <div className="space-y-3">
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  {prepared?<>
   <p className="text-sm">Connected to {prepared.name}: {prepared.address.slice(0,4)}…{prepared.address.slice(-4)}</p>
   <Button disabled={busy} className="w-full" onClick={()=>run(async()=>{const result=await approveBrowserLogin(prepared,openTILL.auth.verifyWalletChallenge);if(active.current)onSuccess(result.user);})}>{busy?'Waiting for wallet…':'Sign in with '+prepared.name}</Button>
   <button type="button" disabled={busy} className="text-sm underline" onClick={()=>setPrepared(null)}>Choose another wallet</button>
  </>:<div className="grid grid-cols-1 gap-3">
   {['Phantom','Solflare'].map(name=><Button key={name} variant="outline" className="h-12 justify-start px-4 text-base" disabled={disabled||busy||Boolean(invitation&&!terms.ready)} onClick={()=>connect(name)}>{name}</Button>)}
   {onSeeker&&<Button variant="outline" className="h-12 justify-start px-4 text-base" disabled={disabled||busy||Boolean(invitation&&!terms.ready)} onClick={onSeeker}>Seeker</Button>}
  </div>}
  {busy&&!prepared&&<p role="status" className="text-sm">Continue in your wallet…</p>}
 </div>;
}
