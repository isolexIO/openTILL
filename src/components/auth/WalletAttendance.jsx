import { useEffect, useState } from 'react';
import { useWallet } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import SolanaWalletProvider from './SolanaWalletProvider';
import { openTILL } from '@/api/openTILLClient';
function Content({onChange}){
 const {publicKey,signMessage}=useWallet();const [user,setUser]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{openTILL.auth.me().then(setUser).catch(e=>setError(e.message));},[]);
 async function clock(){if(busy)return;setBusy(true);setError('');try{
  const result=await openTILL.auth.authenticateWallet({address:publicKey?.toBase58(),signMessage,purpose:user.currently_clocked_in?'clock_out':'clock_in'});
  setUser(result.user);onChange?.(result.user);
 }catch(e){setError(e.message);}finally{setBusy(false);}}
 if(!user?.merchant_id)return error?<p role="alert">{error}</p>:null;
 return <div className="space-y-2"><WalletMultiButton/><button type="button" className="rounded bg-emerald-600 px-4 py-2 text-white disabled:opacity-50" disabled={busy||!publicKey||!signMessage} onClick={clock}>{busy?'Approve in your wallet…':user.currently_clocked_in?'Sign to clock out':'Sign to clock in'}</button><p className="text-xs text-gray-500">Fee-free wallet signature required.</p>{error&&<p role="alert" className="text-red-600">{error}</p>}</div>;
}
export default function WalletAttendance(props){return <SolanaWalletProvider autoConnect><Content {...props}/></SolanaWalletProvider>;}
