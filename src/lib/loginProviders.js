import {getWallets} from '@wallet-standard/app';
import bs58 from 'bs58';
const registry = typeof window === 'undefined' ? null : getWallets();
export const SOLANA_CHAIN='solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ';
async function connectionDeadline(promise){
 let timer;
 try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Phone pairing is unavailable. Use a desktop wallet; support should check WalletConnect allowed origins and relay availability.')),30000);})]);}
 finally{clearTimeout(timer);}
}
export function standardLoginProvider(wallet) {
 let account;
 const provider={
  get publicKey(){return account&&wallet.accounts.some(a=>a.address===account.address)?{toString:()=>account.address}:null;},
  async connect(){
   const result=await wallet.features['standard:connect'].connect();
   account=result.accounts.find(a=>a.chains.includes('solana:mainnet')&&a.features.includes('solana:signMessage'));
   if(!account)throw Error('Jupiter did not provide a Solana account that can sign messages.');
   return {publicKey:provider.publicKey};
  },
  async signMessage(message){
   if(!provider.publicKey)throw Error('Wallet changed. Connect again.');
   const [result]=await wallet.features['solana:signMessage'].signMessage({account,message});
   if(!result||result.signedMessage.length!==message.length||!message.every((b,i)=>b===result.signedMessage[i]))throw Error('Jupiter signed a different message.');
   return {signature:result.signature};
  }
 };
 return provider;
}
export function desktopLoginProvider(name,root=window){
 if(name==='Solflare'){
  if(!root.solflare?.connect||!root.solflare?.signMessage)throw Error('Open or install the Solflare extension, then retry.');
  return root.solflare;
 }
 if(name==='Jupiter'){
  const wallet=registry?.get().find(w=>w.name==='Jupiter'&&w.features['standard:connect']&&w.features['solana:signMessage']);
  if(!wallet)throw Error('Open or install the Jupiter Wallet extension, or choose phone QR sign-in.');
  return standardLoginProvider(wallet);
 }
 throw Error('Unsupported login wallet.');
}
export function qrLoginProvider({projectId,onUri,onStage=()=>{},initClient,origin=window.location.origin}){
 let client,session,account,cancelled=false;
 const provider={
  get publicKey(){return !cancelled&&session&&account?{toString:()=>account}:null;},
  async connect(){
   if(!/^[a-f0-9]{32}$/i.test(projectId||''))throw Error('Phone sign-in is not configured. Contact support.');
   const init=initClient|| (async options=>(await import('@walletconnect/sign-client')).default.init(options));
   onStage('Connecting to the phone sign-in service…');
   client=await connectionDeadline(init({projectId,metadata:{name:'openTILL',description:'Sign in to openTILL on your computer',url:origin,icons:[origin+'/duc-token.png']},logger:'silent'}));
   if(cancelled)throw Error('Phone sign-in cancelled.');
   onStage('Creating a secure QR connection…');
   const connection=await connectionDeadline(client.connect({requiredNamespaces:{solana:{chains:[SOLANA_CHAIN],methods:['solana_signMessage'],events:['accountsChanged','chainChanged']}}}));
   const {uri,approval}=connection;
   if(cancelled)throw Error('Phone sign-in cancelled.');
   if(uri&&!cancelled){onUri(uri);onStage('Scan the QR code with your phone wallet.');}
   session=await approval();
   if(cancelled){await provider.disconnect();throw Error('Phone sign-in cancelled.');}
   const ns=session.namespaces.solana;
   if(!ns?.methods.includes('solana_signMessage')){await provider.disconnect();throw Error('Wallet does not support sign-in messages.');}
   const selected=ns.accounts.find(a=>a.startsWith(SOLANA_CHAIN+':'));
   account=selected?.slice(SOLANA_CHAIN.length+1);
   if(!account||bs58.decode(account).length!==32){await provider.disconnect();throw Error('Wallet returned no valid Solana account.');}
   const invalidate=event=>{if(event.topic===session?.topic){account=null;}};
   client.on('session_delete',invalidate);client.on('session_update',invalidate);client.on('session_event',invalidate);
   provider.cleanup=()=>{client.off('session_delete',invalidate);client.off('session_update',invalidate);client.off('session_event',invalidate);};
   onUri('');
   return {publicKey:provider.publicKey};
  },
  async signMessage(message){
   if(!provider.publicKey)throw Error('Phone wallet changed or disconnected. Connect again.');
   const address=account;
   const result=await client.request({topic:session.topic,chainId:SOLANA_CHAIN,request:{method:'solana_signMessage',params:{pubkey:address,message:bs58.encode(message)}}});
   if(address!==account||cancelled)throw Error('Phone wallet changed. Connect again.');
   return {signature:bs58.decode(result.signature)};
  },
  async disconnect(){
   cancelled=true;account=null;provider.cleanup?.();onUri('');
   const current=session;session=null;
   if(current)await client.disconnect({topic:current.topic,reason:{code:6000,message:'Sign-in finished or cancelled'}});
  }
 };
 return provider;
}

