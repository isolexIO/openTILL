import { useState, useRef, useEffect } from 'react';
import { authDestination } from '@/lib/authDestination';
import { useWallet } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import SolanaWalletProvider from './SolanaWalletProvider';
import { openTILL } from '@/api/openTILLClient';
import { walletEntryTarget } from '@/lib/canonicalAuth';
import MainAuthRedirect from './MainAuthRedirect';

function Inner({mode='login',onDone}) {
 const {publicKey,signMessage,connected}=useWallet();
 const activeAddress = useRef(null);
 activeAddress.current = connected ? publicKey?.toBase58() : null;
 useEffect(() => () => { activeAddress.current = null; }, []);
 const inFlight = useRef(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const submit=async()=>{
  if(inFlight.current)return;
  if(!publicKey||!signMessage)return setError('Connect a wallet that supports message signing');
  inFlight.current=true;
  setBusy(true);setError('');
  try {
   const address=publicKey.toBase58();
   const purpose=mode==='link'?'link':'login';
   const result = await openTILL.auth.authenticateWallet({ address, purpose, signMessage, isCurrent: () => activeAddress.current === address });
   onDone?.(result);
   if(!onDone && purpose==='login')window.location.replace(authDestination(result.user));
  }catch(e){setError(e.message||'Wallet sign-in failed');}finally{inFlight.current=false;setBusy(false);}
 };
 return <div className="space-y-3"><WalletMultiButton/><button type="button" disabled={!connected||busy} onClick={submit} className="w-full rounded-md bg-purple-700 text-white px-4 py-2 disabled:opacity-50">{busy?'Verifying signature...':mode==='link'?'Link this wallet to my account':'Sign in with Solana wallet'}</button>{error&&<p role="alert" className="text-sm text-red-500">{error}</p>}</div>;
}
export default function SolanaSignIn(props){
 const target=walletEntryTarget(props.mode);
 return target?<MainAuthRedirect target={target}/>:<SolanaWalletProvider autoConnect={false}><Inner {...props}/></SolanaWalletProvider>;
}
