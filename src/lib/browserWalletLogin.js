import nacl from 'tweetnacl';
import bs58 from 'bs58';

// Phantom's injected validator currently needs dynamic compilation. Keep that
// compatibility exception in a fixed, minimal document, outside the app bundle.
export function authenticatePhantomPopup({createChallenge,verifyChallenge,purpose='login',invitation,termsAcceptance,registration,expectedAddress,isCurrent=()=>true}) {
  // Keep desktop sign-in in a normal tab as well. Phantom's extension can
  // reject the connection after approval when the site runs in a popup window.
  if(purpose === 'login' || purpose === 'activate' || /Android|iPhone|iPad|iPod/i.test(window.navigator?.userAgent||'')){
    return startPhantomMobile(window,{purpose,invitation,termsAcceptance,registration,expectedAddress});
  }
  return new Promise((resolve,reject)=>{
    const requestId=crypto.randomUUID(),origin=window.location.origin;
    let popup,checking=false,finished=false,expected;
    const finish=(error,result)=>{if(finished)return;finished=true;clearTimeout(deadline);clearInterval(closed);window.removeEventListener('message',receive);popup?.close();if(error)reject(error);else resolve(result);};
    const receive=async event=>{
      if(event.origin!==origin||event.source!==popup||event.data?.requestId!==requestId||event.data?.channel!=='opentill-wallet-auth')return;
      const data=event.data;
      try{
        if(data.type==='ready')popup.postMessage({channel:'opentill-wallet-auth',requestId,type:'connect',purpose,expectedAddress},origin);
        else if(data.type==='connected'){
          if(!isCurrent()||expectedAddress&&data.address!==expectedAddress)throw new Error('Phantom opened a different wallet. Select the wallet connected on the signup page and retry.');
          const challenge=await createChallenge({address:data.address,purpose,invitation,termsAcceptance,registration});
          if(!isCurrent())throw new Error('Wallet changed. Please try again.');
          expected={address:data.address,nonce:challenge.nonce};
          if(!finished)popup.postMessage({channel:'opentill-wallet-auth',requestId,type:'challenge',address:data.address,message:challenge.message,nonce:challenge.nonce},origin);
        }else if(data.type==='proof'&&!checking){
          if(!isCurrent()||expectedAddress&&data.address!==expectedAddress)throw new Error('Wallet changed. Please try again.');
          if(!expected||data.address!==expected.address||data.nonce!==expected.nonce)throw new Error('Wallet proof does not match this sign-in request.');
          checking=true;
          finish(null,await verifyChallenge({nonce:data.nonce,address:data.address,signature:data.signature,purpose}));
        }else if(data.type==='error')finish(new Error(data.message||'Phantom sign-in failed'));
      }catch(error){finish(error);}
    };
    window.addEventListener('message',receive);
    const deadline=setTimeout(()=>finish(new Error('Wallet sign-in timed out. Please try again.')),180000);
    const closed=setInterval(()=>{if(popup?.closed&&!checking)finish(new Error('Wallet sign-in window was closed. Please try again.'));},500);
    popup=window.open('/wallet-auth-bridge.html#'+requestId,'opentill-wallet-auth','popup,width=460,height=660');
    if(!popup)finish(new Error('Allow this site to open its wallet sign-in window, then retry.'));
  });
}

export function startPhantomMobile(root,context){
  const requestId=crypto.randomUUID();
  if(!['login','activate','signup'].includes(context.purpose))throw new Error('Unsupported mobile wallet action');
  root.sessionStorage.setItem('opentill_phantom_auth_'+requestId,JSON.stringify({...context,createdAt:Date.now()}));
  root.location.assign('/wallet-auth-bridge.html#mobile:'+requestId);
  // Navigation replaces this document; never open a second wallet browser tab.
  return new Promise(()=>{});
}

export function browserWallet(root, name) {
  // Never use window.ethereum or a shared window.solana supplied by another wallet.
  const provider = name === 'Phantom' ? root.phantom?.solana || (root.solana?.isPhantom ? root.solana : null) : name === 'Solflare' ? root.solflare : null;
  if (!provider?.connect || !provider?.signMessage) throw new Error(`Open this page in ${name}'s browser on mobile, or install and unlock the ${name} browser extension on your computer.`);
  return provider;
}
export async function prepareBrowserLogin({provider,createChallenge,purpose='login',invitation,termsAcceptance}) {
  const result = await provider.connect();
  const address = (result?.publicKey || provider.publicKey)?.toString();
  if (!address) throw new Error('The wallet returned no Solana account. Unlock it and try again.');
  const challenge = await createChallenge({address,purpose,invitation,termsAcceptance});
  if (!challenge?.nonce || !challenge.message) throw new Error('Could not prepare a wallet sign-in request.');
  if (provider.publicKey?.toString() !== address) throw new Error('Wallet changed. Connect again.');
  return {provider,address,...challenge,purpose,preparedAt:Date.now()};
}
export async function approveBrowserLogin(prepared,verifyChallenge) {
  const {provider,address,message,nonce,purpose,preparedAt}=prepared;
  if (Date.now()-preparedAt>=270000) throw new Error('Sign-in request expired. Connect again for a fresh request.');
  if (provider.publicKey?.toString()!==address) throw new Error('Wallet changed. Connect again.');
  // Invoke from the user's click, before any network request or asynchronous work.
  const signed=await provider.signMessage(new TextEncoder().encode(message),'utf8');
  let signature=signed?.signature ?? signed;
  if(typeof signature==='string')signature=bs58.decode(signature);
  signature=Uint8Array.from(signature||[]);
  if(signature.length!==64||!nacl.sign.detached.verify(new TextEncoder().encode(message),signature,bs58.decode(address))) throw new Error('The wallet did not sign this sign-in request. Please reconnect and retry.');
  if(provider.publicKey?.toString()!==address)throw new Error('Wallet changed. Connect again.');
  return verifyChallenge({nonce,address,signature:Array.from(signature),purpose});
}
export function walletError(error) {
  const nested=error?.error?.data?.originalError?.message||error?.data?.originalError?.message||error?.cause?.message;
  const message=nested || error?.message || 'Wallet request failed. Unlock your wallet and try again.';
  if(/internal json-rpc error/i.test(message))return 'Your wallet could not open the connection. Open and unlock its extension or app, then retry. Wallet reported: '+message;
  return message;
}
