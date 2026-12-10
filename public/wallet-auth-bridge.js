(() => {
 'use strict';
 const origin=location.origin,fragment=location.hash.slice(1),mobile=fragment.startsWith('mobile:'),requestId=mobile?fragment.slice(7):fragment,opener=window.opener;
 const status=document.querySelector('#status'),error=document.querySelector('#error'),account=document.querySelector('#account'),button=document.querySelector('#approve');
 let provider,challenge,connecting=false,started=0,connectedAddress,mobileContext,connectContext;
 let walletName='Phantom';
 const choice=document.createElement('button');
 choice.textContent='Use Solflare instead';choice.hidden=true;
 button.insertAdjacentElement('afterend',choice);
 choice.onclick=()=>{
  if(button.disabled||connecting&&!challenge)return;
  walletName=walletName==='Phantom'?'Solflare':'Phantom';
  challenge=null;connectedAddress=null;connecting=false;provider=null;
  account.textContent='';error.textContent='';reset.hidden=true;
  document.querySelector('h1').textContent=(connectContext?.purpose==='signup'?'Create account with ':'Sign in with ')+walletName;
  choice.textContent='Use '+(walletName==='Phantom'?'Solflare':'Phantom')+' instead';
  offerConnection(connectContext);
 };
 const reset=document.createElement('button');
 reset.textContent='Disconnect wallet';reset.hidden=true;
 button.insertAdjacentElement('afterend',reset);
 reset.onclick=async()=>{
  reset.disabled=true;
  try {
   await provider.disconnect();
   challenge=null;connectedAddress=null;connecting=false;
   error.textContent='Disconnected. Choose your wallet, then connect again.';
   reset.hidden=true;offerConnection(connectContext);
  } catch {error.textContent=walletName+' could not disconnect. You can choose another wallet.';}
  finally {reset.disabled=false;}
 };
 const send=(type,data={})=>{if(!mobile)opener?.postMessage({channel:'opentill-wallet-auth',requestId,type,...data},origin);};
 const fail=e=>{button.disabled=true;status.textContent='Sign-in could not be completed.';error.textContent=e.message||'Wallet request failed';send('error',{message:error.textContent});};
 const api=async(path,body)=>{
  const response=await fetch('/api/wallet/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
  const result=await response.json();if(!response.ok)throw Error(result.error||'Wallet sign-in failed');return result;
 };
 function destination(user){
  const role=user.role;
  if(['super_admin','root_admin','admin'].includes(role))return '/SuperAdmin';
  if(role==='builder')return '/BuilderDashboard';
  if(['ambassador','dealer_admin'].includes(role))return '/DealerDashboard';
  if(['merchant_owner','merchant_admin','merchant_manager'].includes(role))return '/SystemMenu';
  if(['driver','delivery'].includes(role))return '/DriverDashboard';
  if(role==='kitchen')return '/KitchenDisplay';
  if(['staff','employee','cashier','manager'].includes(role)){
   const staffRole=user.staff_role||user.profile?.staff_role;
   return staffRole==='kitchen'?'/KitchenDisplay':staffRole==='delivery'||staffRole==='driver'?'/DriverDashboard':'/POS';
  }
  return role==='customer'?'/CustomerPortal':'/Home';
 }
 function prepare(data){
  if(!provider||data.address!==connectedAddress||typeof data.message!=='string'||!data.message||typeof data.nonce!=='string')throw Error('Invalid wallet sign-in request');
  challenge=data;started=Date.now();button.disabled=false;button.textContent='Approve in '+walletName;status.textContent='Ready. Tap below to approve the fee-free message in '+walletName+'.';
 }
 async function connect(purpose,expectedAddress){
  if(connecting)return;connecting=true;
  if(purpose==='signup')document.querySelector('h1').textContent='Create account with '+walletName;
  provider=walletName==='Solflare'?window.solflare:(window.phantom?.solana||(window.solana?.isPhantom?window.solana:null));
  if(!provider?.connect||!provider?.signMessage)throw Error('Open openTILL inside '+walletName+' on mobile, or enable its desktop extension.');
  // A new signup must ask the wallet again instead of silently reusing an
  // account authorized during a previous login in this browser.
  if(purpose==='signup'&&!expectedAddress&&provider.isConnected&&provider.disconnect)await provider.disconnect();
  const result=await provider.connect();connectedAddress=(result?.publicKey||provider.publicKey)?.toString();
  if(!connectedAddress)throw Error(walletName+' returned no Solana account.');
  if(expectedAddress&&connectedAddress!==expectedAddress)throw Error(walletName+' opened a different wallet than the one selected for signup. Switch to '+expectedAddress+' in your wallet, then retry.');
  account.textContent=connectedAddress;status.textContent='Preparing your wallet message…';
  if(mobile){
   const c=mobileContext;
   const data=await api('challenge',{address:connectedAddress,purpose:c.purpose,...(c.invitation?{invitation:c.invitation}:{}),...(c.termsAcceptance?{terms_acceptance:c.termsAcceptance}:{}),...(c.registration?{registration:c.registration}:{})});
   prepare({...data,address:connectedAddress});
  }else send('connected',{address:connectedAddress});
 }
 if(!/^[-a-f0-9]{36}$/.test(requestId)||!mobile&&!opener){error.textContent='Start with Connect Phantom on the openTILL login page.';return;}
 window.addEventListener('message',async event=>{
  if(mobile||event.origin!==origin||event.source!==opener||event.data?.requestId!==requestId||event.data?.channel!=='opentill-wallet-auth')return;
  const data=event.data;
  try{if(data.type==='connect')offerConnection(data);else if(data.type==='challenge')prepare(data);}catch(e){fail(e);}
 });
 function offerConnection(context) {
  connectContext=context;
  button.disabled=false;
  button.textContent='Connect '+walletName;choice.hidden=false;
  status.textContent='Tap Connect '+walletName+' to open your wallet.';
 }
 button.onclick=async()=>{
  if(button.disabled)return;
  if(!challenge){
   button.disabled=true;
   try { await connect(connectContext.purpose,connectContext.expectedAddress); }
   catch(e) {
    connecting=false;
    const detail=e.message||'Could not connect Phantom.';
    error.textContent=walletName+' connection failed'+(typeof e.code==='number'?' ('+e.code+')':'')+': '+detail;
    if(/unexpected|internal/i.test(detail)) error.textContent+=' The wallet could not complete this connection. You can choose another wallet below.';

    reset.hidden=!provider?.disconnect;
    offerConnection(connectContext);
   }
   return;
  }
  try{
   if(Date.now()-started>=270000||provider.publicKey?.toString()!==connectedAddress)throw Error('Wallet changed or this request expired. Go back to login and connect again.');
   button.disabled=true;status.textContent='Approve the message in '+walletName+'…';
   // Signing starts directly from this tap, before any network request.
   const signed=await provider.signMessage(new TextEncoder().encode(challenge.message),'utf8');
   const signature=Array.from(signed?.signature??signed??[]);
   if(signature.length!==64||provider.publicKey?.toString()!==connectedAddress)throw Error(walletName+' returned an invalid wallet proof');
   const proof={address:connectedAddress,nonce:challenge.nonce,signature};status.textContent='Verifying your signature…';
   if(mobile){
    const result=await api('verify',proof);
    if(!result.success||!result.user||typeof result.token!=='string'||!result.token)throw Error('Wallet authentication failed');
    localStorage.setItem('opentill_access_token',result.token);
    for(const key of ['pinLoggedInUser','pinSessionToken','dealerToken','dealerData'])localStorage.removeItem(key);
    for(const key of ['opentill_preview_original_token','opentill_preview_merchant_name'])sessionStorage.removeItem(key);
    if(['ambassador','dealer_admin'].includes(result.user.role))localStorage.setItem('dealerToken',result.token);
    location.replace(destination(result.user));
   }else send('proof',proof);
  }catch(e){fail(e);}
 };
 if(mobile){
  try{
   const key='opentill_phantom_auth_'+requestId,stored=sessionStorage.getItem(key);sessionStorage.removeItem(key);
   mobileContext=JSON.parse(stored||'null');
   if(!mobileContext||!['login','activate','signup'].includes(mobileContext.purpose)||!Number.isFinite(mobileContext.createdAt)||Date.now()-mobileContext.createdAt>600000||mobileContext.createdAt>Date.now()+5000)throw Error('This wallet request expired. Go back to login and connect again.');
   offerConnection(mobileContext);
  }catch(e){fail(e);}
 }else send('ready');
})();
