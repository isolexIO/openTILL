import React,{useState} from 'react';
import {Button} from '@/components/ui/button';
import ImportKeyScreen from './ImportKeyScreen';
import RestoreFromBackup from './RestoreFromBackup';
import {walletSelectorClass} from './walletStyles';
export default function RestoreWallet({expectedAddress,userId,onDone,onBack}){
 const [method,setMethod]=useState('phrase');
 return <div className="space-y-4 text-white">
  <h2 className="text-2xl font-bold">Use your wallet on this device</h2>
  <p className="text-slate-300 text-sm">Restore the same address and balances. You do not need to create a new wallet or move your funds.</p>
  {expectedAddress&&<p className="text-sm break-all">Wallet to restore: <span className="font-mono">{expectedAddress}</span></p>}
  <div className="grid grid-cols-2 gap-2" role="group" aria-label="Restore method">
   <Button variant="outline" aria-pressed={method==='phrase'} className={walletSelectorClass(method==='phrase')} onClick={()=>setMethod('phrase')}>Recovery phrase</Button>
   <Button variant="outline" aria-pressed={method==='file'} className={walletSelectorClass(method==='file')} onClick={()=>setMethod('file')}>Backup file</Button>
  </div>
  {method==='phrase'?<ImportKeyScreen hideMethodSelector expectedAddress={expectedAddress} userId={userId} onDone={onDone} onBack={onBack}/>:<><RestoreFromBackup expectedAddress={expectedAddress} userId={userId} onRestored={address=>onDone({address})}/><Button variant="ghost" onClick={onBack}>Back</Button></>}
 </div>;
}
