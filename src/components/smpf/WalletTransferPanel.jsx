import React,{useState,useEffect} from 'react';
import QRCode from 'qrcode';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {getWallet} from '@/lib/smpfWalletStore';
import {decryptWallet} from '@/lib/smpfCrypto';
import {walletRestoreUrl,downloadBackup,backupFilename} from '@/lib/smpfDeviceTransfer';
import RestoreWallet from './RestoreWallet';
export default function WalletTransferPanel({address,hasLocalWallet,onRestored,userId,customer=false}){
 const [password,setPassword]=useState(''),[backup,setBackup]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[qr,setQr]=useState(''),[copied,setCopied]=useState(false);
 const link=walletRestoreUrl(window.location.origin,address,customer);
 useEffect(()=>{let live=true;setBackup(null);setPassword('');setQr('');QRCode.toDataURL(link,{width:180,margin:2}).then(v=>{if(live)setQr(v);}).catch(()=>{});return()=>{live=false;};},[link]);
 async function prepare(){
  if(busy)return;setBusy(true);setError('');let recovered;
  try{const record=await getWallet(address);if(!record?.backup)throw Error('Restore this wallet on this device before creating a transfer backup.');recovered=await decryptWallet(record.backup,password);if(recovered.address!==address)throw Error('This backup belongs to another wallet.');setBackup(record.backup);setPassword('');}
  catch(e){setError(e.message||'Could not prepare backup.');}finally{recovered?.secretKey.fill(0);setBusy(false);}
 }
 const file=()=>new File([JSON.stringify(backup,null,2)],backupFilename(address),{type:'application/json'});
 let shareSupported=false;try{shareSupported=!!backup&&typeof navigator.canShare==='function'&&navigator.canShare({files:[file()]});}catch{}
 async function share(){try{await navigator.share({files:[file()],title:'SMPF encrypted wallet backup'});setError('');}catch(e){if(e.name!=='AbortError')setError('Sharing is unavailable. Download the backup file and use Files, AirDrop, Nearby Share or USB.');}}
 async function copy(){try{await navigator.clipboard.writeText(link);setCopied(true);}catch{setError('Copy the restore link shown below.');}}
 return <section className="rounded-xl border border-indigo-400/40 bg-slate-900 p-5 space-y-5 text-white" aria-label="Wallet backup and device transfer">
  <h2 className="text-xl font-bold">Back up or use another device</h2>
  <p className="text-slate-300 text-sm">Works in either direction: computer to phone, or phone to computer.</p>
  {hasLocalWallet?<div className="space-y-3">
   <h3 className="font-semibold">1. Save your encrypted backup</h3>
   <p className="text-sm text-slate-300">Keep your 12 recovery words if your wallet was created with them. Every SMPF wallet can also use an encrypted backup file. Custom-address wallets require the file or their original private key.</p>
   {!backup?<><label className="block text-sm">Current wallet password<Input type="password" aria-label="Current wallet password" autoComplete="current-password" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)} className="bg-slate-950 text-white border-slate-500 mt-1"/></label><Button disabled={busy||!password} className="bg-indigo-600 hover:bg-indigo-500 text-white" onClick={prepare}>{busy?'Checking backup…':'Prepare encrypted backup'}</Button></>:<div className="space-y-3"><p role="status" className="text-emerald-300 text-sm">Backup verified. Use your current wallet password to open it on the other device.</p><div className="flex flex-wrap gap-3"><Button onClick={()=>downloadBackup(backup,address)} className="bg-indigo-600 hover:bg-indigo-500 text-white">Download backup file</Button>{shareSupported&&<Button onClick={share} className="bg-indigo-600 hover:bg-indigo-500 text-white">Share encrypted backup</Button>}</div></div>}
  </div>:<RestoreWallet expectedAddress={address||undefined} userId={userId} onDone={onRestored} onBack={()=>{window.location.href=customer?'/CustomerPortal':'/SMPFWallet';}}/>}
  <div className="space-y-3 border-t border-white/15 pt-4">
   <h3 className="font-semibold">2. Open SMPF on your other device</h3>
   <p className="text-sm text-slate-300">Scan this code with your phone camera, or copy the link to your computer. The code opens the restore screen; it contains no recovery words or private key.</p>
   {qr&&<img src={qr} alt="Open SMPF restore on another device" className="w-44 h-44 rounded bg-white"/>}
   <a href={link} className="block text-indigo-200 underline break-all text-sm">{link}</a><Button onClick={copy} className="bg-slate-700 hover:bg-slate-600 text-white">{copied?'Restore link copied':'Copy restore link'}</Button>
   <h3 className="font-semibold">3. Restore the same wallet</h3>
   <p className="text-sm text-slate-300">Choose Recovery phrase and enter your words, or choose Backup file and open the file with its wallet password. Check that the restored address matches this wallet. Your wallet password is separate from your staff PIN.</p>
   <p className="text-sm text-amber-200">Keep your original backup. Send only the encrypted file using a trusted transfer method, and keep its password separate.</p>
  </div>{error&&<p role="alert" className="text-red-300">{error}</p>}
 </section>;
}
