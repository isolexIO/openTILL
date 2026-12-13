import {useEffect,useRef,useState} from 'react';
import QRCode from 'qrcode';
import {Button} from '@/components/ui/button';
import {Card,CardHeader,CardTitle,CardDescription,CardContent} from '@/components/ui/card';
import RoleTermsConsent from './RoleTermsConsent';
import SignupLocation from '@/components/onboarding/SignupLocation';
import {useSignupTerms} from '@/lib/useSignupTerms';
import {openTILL} from '@/api/openTILLClient';
import {authDestination} from '@/lib/authDestination';
import {prepareBrowserLogin,approveBrowserLogin,walletError} from '@/lib/browserWalletLogin';
import {desktopLoginProvider,qrLoginProvider} from '@/lib/loginProviders';
import {OpenTillMobileWalletAdapter} from '@/lib/mobileWalletAdapter';
import {authenticateMobileWallet} from '@/lib/mobileWalletLogin';

export default function WalletLogin({onSuccess}){
 const invitation=new URLSearchParams(location.hash.slice(1)).get('invite')||new URLSearchParams(location.search).get('token');
 const terms=useSignupTerms(undefined,invitation);
 const [place,setPlace]=useState(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[prepared,setPrepared]=useState(null),[uri,setUri]=useState(''),[qr,setQr]=useState(''),[stage,setStage]=useState('');
 const current=useRef(0),inFlight=useRef(false),phone=useRef(null);
 const ua=navigator.userAgent,android=/Android/i.test(ua),mobile=/Android|iPhone|iPad|iPod/i.test(ua);
 const allowed=!invitation||terms.ready;
 const context={purpose:invitation?'activate':'login',invitation,termsAcceptance:terms.acceptance};
 const createChallenge = options => openTILL.auth.createWalletChallenge(
  invitation && place && options.purpose === 'activate'
    ? {...options, registration:{signup_location:place}}
    : options
 );
 useEffect(()=>()=>{current.current++;phone.current?.disconnect().catch(()=>{});},[]);
 useEffect(()=>{let active=true;setQr('');if(uri)QRCode.toDataURL(uri,{width:300,margin:3,errorCorrectionLevel:'M'}).then(v=>{if(active)setQr(v);}).catch(()=>{if(active)setError('Could not create the QR code. Try again.');});return()=>{active=false;};},[uri]);
 const finish=user=>{history.replaceState({},'',location.pathname);if(onSuccess)onSuccess(user);else location.replace(authDestination(user));};
 const cancel=()=>{current.current++;inFlight.current=false;phone.current?.disconnect().catch(()=>{});phone.current=null;setUri('');setPrepared(null);setBusy(false);setStage('');};
 useEffect(()=>{if(!uri)return;const timer=setTimeout(()=>{cancel();setError('QR code expired. Start phone sign-in again.');},240000);return()=>clearTimeout(timer);},[uri]);
 async function run(action){
  if(inFlight.current||!allowed)return;
  const attempt=++current.current;inFlight.current=true;setBusy(true);setError('');
  try{await action(attempt);}catch(e){if(current.current===attempt){setError(walletError(e));setPrepared(null);setUri('');phone.current?.disconnect().catch(()=>{});phone.current=null;}}
  finally{if(current.current===attempt){inFlight.current=false;setBusy(false);setStage('');}}
 }
 const connect=name=>run(async attempt=>{
  setPrepared(null);setStage(name==='Phone'?'Preparing secure phone connection…':'Connect '+name+'…');
  const provider=name==='Phone'?qrLoginProvider({projectId:import.meta.env.VITE_WALLETCONNECT_PROJECT_ID,onStage:value=>{if(current.current===attempt)setStage(value);},onUri:value=>{if(current.current===attempt)setUri(value);}}):desktopLoginProvider(name);
  if(name==='Phone')phone.current=provider;
  const result=await prepareBrowserLogin({provider,createChallenge,...context});
  if(current.current===attempt)setPrepared({...result,name:name==='Phone'?'your phone wallet':name});
 });
 const mobileConnect=()=>run(async attempt=>{
  const adapter=new OpenTillMobileWalletAdapter();
  const result=await authenticateMobileWallet({signIn:getChallenge=>adapter.signInWithChallenge(getChallenge),createChallenge,verifyChallenge:openTILL.auth.verifyWalletChallenge,...context,onStage:setStage});
  if(current.current===attempt)finish(result.user);
 });
 const approve=()=>run(async attempt=>{
  setStage('Approve the sign-in message in '+prepared.name+'…');
  const result=await approveBrowserLogin(prepared,openTILL.auth.verifyWalletChallenge);
  if(current.current===attempt){phone.current?.disconnect().catch(()=>{});phone.current=null;finish(result.user);}
 });
 return <Card><CardHeader><CardTitle>{invitation?'Activate your account':'Sign in to openTILL'}</CardTitle><CardDescription>Connect your wallet and approve a sign-in message. No payment is required.</CardDescription></CardHeader><CardContent className="space-y-4">
  <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-950"><strong>Recommended: Jupiter Mobile.</strong> Use its wallet browser on your phone, or scan the Jupiter sign-in QR to log in on a computer. Keep Solflare or Android MWA if you prefer. <a className="underline" href="https://jup.ag/mobile" target="_blank" rel="noopener noreferrer">Get Jupiter Mobile</a></div>
  {invitation && <SignupLocation light value={place} onChange={setPlace} disabled={busy || !!prepared}/>}
  {invitation&&<RoleTermsConsent state={terms} disabled={busy}/>}
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  {prepared?<div className="space-y-3"><p className="text-sm">Connected: {prepared.address.slice(0,6)}…{prepared.address.slice(-6)}</p><Button disabled={busy} className="w-full" onClick={approve}>Approve sign-in in {prepared.name}</Button><Button variant="outline" disabled={busy} className="w-full" onClick={cancel}>Choose another wallet</Button></div>:<>
   {android?<Button className="h-auto min-h-12 w-full touch-manipulation whitespace-normal py-3" disabled={busy||!allowed} onClick={mobileConnect}>Connect Solana mobile wallet (MWA)</Button>:<>
    {mobile&&<p className="text-sm text-slate-600">MWA is available on Android. On iPhone, open this page in your Solflare or Jupiter wallet browser.</p>}
    {['Jupiter','Solflare'].map(name=><Button key={name} variant="outline" className="w-full min-h-12" disabled={busy||!allowed} onClick={()=>connect(name)}>{name==='Jupiter'?'Jupiter — recommended':name}</Button>)}
    {!mobile&&<Button className="w-full min-h-12" disabled={busy||!allowed} onClick={()=>connect('Phone')}>Sign in with Jupiter QR</Button>}
   </>}
  </>}
  {busy&&<p role="status" className="text-sm">{stage||'Continue in your wallet…'}</p>}
  {busy&&phone.current&&!uri&&!prepared&&<Button variant="outline" onClick={cancel}>Cancel phone sign-in</Button>}
  {uri&&<div className="rounded-lg bg-white p-4 text-center text-slate-900 space-y-3">{qr?<img src={qr} alt="Scan with Jupiter to sign in on this computer" className="mx-auto w-full max-w-[300px]"/>:<p>Generating QR code…</p>}<p className="text-sm">Scan using Jupiter’s wallet scanner, approve the connection, then approve the sign-in message. This signs in <strong>this computer</strong>. Solflare users can use the Solflare browser extension; its Solana Pay scanner does not accept this connection QR.</p><Button variant="outline" onClick={cancel}>Cancel phone sign-in</Button></div>}
 </CardContent></Card>;
}
