import {useEffect,useId,useRef,useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import SolanaWalletProvider from '@/components/auth/SolanaWalletProvider';
import {useWallet} from '@solana/wallet-adapter-react';
import {WalletMultiButton} from '@solana/wallet-adapter-react-ui';
import {preparedSNSTransaction,verifiedSNSSignedTransaction} from '@/lib/snsTransaction';
import {loadSMPFDispenserWallets,signSMPFDispenserTransaction} from '@/lib/smpfDispenserWallet';

const api=(action,body={})=>openTILL.sns(action,body);
const sol=value=>(Number(value)/1e9).toLocaleString(undefined,{maximumFractionDigits:9});
const states={requested:'Ready to register',prepared:'Ready for wallet approval',submitted:'Confirming on Solana',active:'Registered',retryable:'Ready to retry',needs_attention:'Needs attention'};
function Fees({quote,setup=false}) {
 if(!quote)return null;
 return <div className="rounded-lg bg-slate-100 dark:bg-slate-800 p-4 text-sm space-y-1"><p>Solana account rent: {sol(quote.rent_lamports)} SOL</p><p>Network fee: {sol(quote.network_fee_lamports)} SOL</p><p>openTILL registration fee: 0 SOL</p><p className="font-semibold">Total: {sol(quote.total_lamports)} SOL</p><p>{setup?'The current parent owner wallet pays these one-time setup fees.':'Your selected wallet pays these fees and owns the registered name.'}</p></div>;
}

function Panel({ownerType,ownerId,onUpdate}) {
 const walletInputId=useId();
 const {publicKey,signTransaction}=useWallet();
 const [data,setData]=useState(null),[label,setLabel]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [mode,setMode]=useState('external'),[local,setLocal]=useState(null),[localAddress,setLocalAddress]=useState(''),[password,setPassword]=useState(''),[prepared,setPrepared]=useState(null);
 const alive=useRef(false),walletVersion=useRef(0),payerRef=useRef('');
 const context={owner_type:ownerType,owner_id:ownerId};
 const payer=mode==='local'?localAddress:publicKey?.toBase58()||'';
 payerRef.current=payer;
 async function load() {
  try {const result=await api('status',context);if(alive.current)setData(result);}
  catch(e){if(alive.current)setError(e.message);}
 }
 useEffect(()=>{alive.current=true;load();return()=>{alive.current=false;walletVersion.current++;};},[]);
 useEffect(()=>{walletVersion.current++;setPrepared(null);setPassword('');},[mode,payer]);
 useEffect(()=>{const submitted=data?.registration?.status==='submitted';if(!data||(!submitted&&data.automation?.ready))return;const timer=setInterval(load,submitted?5000:10000);return()=>clearInterval(timer);},[!!data,data?.registration?.status,data?.automation?.ready]);
 async function chooseMode(value) {
  setMode(value);setError('');
  if(value!=='local'||local)return;
  setBusy(true);
  try {const result=await loadSMPFDispenserWallets();if(!alive.current)return;setLocal(result);setLocalAddress(result.wallets[0]?.address||'');if(!result.wallets.length)setError('Restore your SMPF wallet on this device first, or connect an external wallet.');}
  catch(e){if(alive.current)setError(e.message);}
  finally{if(alive.current)setBusy(false);}
 }
 async function prepare() {
  const version=walletVersion.current,selected=payer;
  setBusy(true);setError('');setNotice('');setPrepared(null);
  try {
   if(!selected)throw Error('Select a wallet to pay the registration fees.');
   if(!data?.registration)await api('request',{...context,label:label.trim(),wallet:selected});
   const result=await api('prepare',{...context,wallet:selected});
   if(!alive.current||version!==walletVersion.current||selected!==payerRef.current)return;
   if(result.status==='active'||result.registration?.status==='active'){await load();return;}
   preparedSNSTransaction(result,selected);setPrepared({...result,payer:selected});await load();
  }catch(e){if(alive.current)setError(e.message);await load();}
  finally{if(alive.current)setBusy(false);}
 }
 async function register() {
  const version=walletVersion.current,selected=payer;
  setBusy(true);setError('');setNotice('');
  try {
   if(!prepared||selected!==prepared.payer)throw Error('Review the registration fees for this wallet first.');
   const transaction=preparedSNSTransaction(prepared,selected);
   // Keep a separate original: wallet adapters may mutate their input transaction.
   const original=preparedSNSTransaction(prepared,selected);
   const signed=mode==='local'?await signSMPFDispenserTransaction({transaction,address:selected,password,context:local}):await signTransaction(transaction);
   if(!alive.current||version!==walletVersion.current||payerRef.current!==selected)throw Error('Wallet changed. Review a fresh registration transaction.');
   const signed_transaction=verifiedSNSSignedTransaction(original,signed,selected);
   const result=await api('submit',{...context,signed_transaction});
   if(alive.current)setNotice(result.message||(result.status==='active'?'Your SNS name is registered.':'Transaction submitted. Registration will finish automatically after Solana confirms it.'));
   await onUpdate?.();
  }catch(e){if(alive.current)setError(e.message);}
  finally{if(alive.current){setPassword('');setPrepared(null);setBusy(false);await load();}}
 }
 const r=data?.registration,ready=data?.automation?.ready;
 const statusNotice=notice&&r?.status==='active'?'Your SNS name is registered.':notice;
 const payable=!r||['requested','prepared','retryable'].includes(r.status);
 const wrongWallet=!!r?.wallet&&r.wallet!==payer;
 return <section className="rounded-xl border bg-white dark:bg-gray-900 p-5 space-y-4">
  <h3 className="font-bold text-lg">openTILL.sns subdomain</h3>
  <p className="text-sm">Register your Solana identity using your wallet. You pay Solana rent and network fees; openTILL authorizes the subdomain automatically. This is a Solana name, not a website address. The parent owner retains subdomain administration rights.</p>
  {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
  {statusNotice&&<p role="status" className="text-green-700 dark:text-green-300">{statusNotice}</p>}
  {data&&!ready&&<p className="rounded-lg bg-amber-50 text-amber-950 p-3">Automatic registration setup is not complete. {data.automation?.reason||'The parent domain must authorize the registration signer.'}</p>}
  {r&&<div className="space-y-2"><p className="text-lg font-semibold break-all">{r.domain}</p><p>Status: {states[r.status]||r.status}</p><p className="text-sm break-all">Name owner and fee payer: {r.wallet}</p>{r.signature&&<a className="block underline text-blue-700 dark:text-blue-300 break-all" href={'https://explorer.solana.com/tx/'+r.signature} target="_blank" rel="noreferrer">View registration transaction</a>}{r.status==='active'&&<a className="block underline text-blue-700 dark:text-blue-300" href={'https://www.sns.id/domain/'+r.domain} target="_blank" rel="noreferrer">View name on SNS</a>}{r.status==='submitted'&&<p className="text-sm">Confirmation continues automatically, even if you leave this page.</p>}</div>}
  {data&&payable&&<>
   {!r&&<label className="block text-sm">Choose your name<Input value={label} onChange={e=>{setLabel(e.target.value);setPrepared(null);}} disabled={busy} placeholder="your-name"/><span>.openTILL.sns · 3–32 letters, numbers, hyphens or emojis</span></label>}
   <fieldset disabled={busy} className="space-y-2"><legend className="text-sm font-medium">Wallet that pays fees and receives the name</legend><div className="flex flex-wrap gap-4"><label><input type="radio" name={walletInputId} checked={mode==='external'} onChange={()=>chooseMode('external')}/> Connected wallet</label><label><input type="radio" name={walletInputId} checked={mode==='local'} onChange={()=>chooseMode('local')}/> SMPF wallet on this device</label></div></fieldset>
   {mode==='external'?<WalletMultiButton/>:<label className="block text-sm">SMPF wallet<select className="w-full border rounded p-2 bg-white text-gray-900" disabled={busy} value={localAddress} onChange={e=>setLocalAddress(e.target.value)}><option value="">Select a wallet</option>{local?.wallets?.map(w=><option key={w.address} value={w.address}>{w.address}</option>)}</select></label>}
   {wrongWallet&&<p className="text-sm">Connect the name owner wallet shown above to pay its registration fees.</p>}
   {prepared?<><Fees quote={prepared.quote}/>{mode==='local'&&<label className="block text-sm">SMPF wallet password<Input type="password" autoComplete="off" value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/><span>Your wallet is unlocked locally on this device.</span></label>}<Button disabled={busy||wrongWallet||!ready||(mode==='local'?!password:!signTransaction)} onClick={register}>Pay fees and register</Button><p className="text-xs">Fee quotes expire with the Solana transaction. If needed, review a new quote.</p></>:<Button disabled={busy||!ready||!payer||wrongWallet||(!r&&!label.trim())} onClick={prepare}>Review registration fees</Button>}
  </>}
  <Button type="button" variant="outline" disabled={busy} onClick={()=>{setError('');load();}}>Refresh status</Button>
 </section>;
}
export default function SNSSubdomainRegistration(props){return <SolanaWalletProvider><Panel key={props.ownerType+':'+props.ownerId} {...props}/></SolanaWalletProvider>;}

function AuthorityPanel() {
 const {publicKey,signTransaction}=useWallet();
 const [data,setData]=useState(null),[prepared,setPrepared]=useState(null),[accepted,setAccepted]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const alive=useRef(false),payerRef=useRef('');const payer=publicKey?.toBase58()||'';payerRef.current=payer;
 async function load(){try{const result=await api('automation-status');if(alive.current)setData(result);}catch(e){if(alive.current)setError(e.message);}}
 useEffect(()=>{alive.current=true;load();return()=>{alive.current=false;};},[]);
 useEffect(()=>{setPrepared(null);setAccepted(false);},[payer]);
 useEffect(()=>{if(data?.setup?.status!=='submitted')return;const timer=setInterval(load,5000);return()=>clearInterval(timer);},[data?.setup?.status]);
 async function prepare(){
  const selected=payer;setBusy(true);setError('');setNotice('');setPrepared(null);setAccepted(false);
  try{const result=await api('automation-prepare',{wallet:selected});if(!alive.current||selected!==payerRef.current)return;if(result.status==='active'||result.automation?.ready){await load();return;}preparedSNSTransaction(result,selected);setPrepared({...result,payer:selected});await load();}
  catch(e){if(alive.current)setError(e.message);}finally{if(alive.current)setBusy(false);}
 }
 async function authorize(){
  const selected=payer;setBusy(true);setError('');setNotice('');
  try{
   if(!accepted||!prepared||prepared.payer!==selected)throw Error('Review the dedicated signer and fees before approving.');
   const original=preparedSNSTransaction(prepared,selected),transaction=preparedSNSTransaction(prepared,selected);
   const signed=await signTransaction(transaction);
   if(!alive.current||selected!==payerRef.current)throw Error('Wallet changed. Prepare a fresh authorization.');
   const signed_transaction=verifiedSNSSignedTransaction(original,signed,selected);
   const result=await api('automation-submit',{signed_transaction});
   if(alive.current)setNotice(result.status==='active'?'Automatic registration is enabled.':'Authorization submitted. Waiting for finalized Solana confirmation.');
  }catch(e){if(alive.current)setError(e.message);}
  finally{if(alive.current){setBusy(false);setPrepared(null);setAccepted(false);await load();}}
 }
 const a=data?.automation,setup=data?.setup,transferring=setup?.status==='submitted';
 const statusNotice=notice&&a?.ready&&setup?.status==='active'?'Automatic registration is enabled.':notice;
 return <section className="rounded-xl border border-blue-200 bg-blue-50 dark:bg-slate-900 p-5 space-y-4">
  <h3 className="font-bold text-lg">Automatic SNS registration</h3>
  <p className="text-sm">One-time setup transfers openTILL.sns parent control to the dedicated server signer. It can create and administer subdomains. Each user signs and pays for their own registration; the server signer does not fund it. Existing child ownership stays unchanged.</p>
  <p className="text-sm">The setup also preserves the current Solana payment address and existing profile records for openTILL.sns. Securely back up the dedicated signer file on the server before approval.</p>
  {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}{statusNotice&&<p role="status">{statusNotice}</p>}
  {a&&<><p className="text-sm break-all">Current parent owner: {a.current_owner||'Unavailable'}</p><p className="text-sm break-all">Dedicated SNS signer: {a.authority||'Not configured'}</p><p>{a.ready?'Automatic registration is ready.':a.reason}</p></>}
  {setup?.signature&&<a className="block underline text-blue-700 dark:text-blue-300 break-all" href={'https://explorer.solana.com/tx/'+setup.signature} target="_blank" rel="noreferrer">View parent authorization transaction</a>}
  {a?.configured&&!a.ready&&!transferring&&<>
   <WalletMultiButton/>
   {payer&&payer!==a.current_owner&&<p className="text-sm">Connect the current parent owner wallet shown above.</p>}
   {prepared?<><Fees quote={prepared.quote} setup/><p className="text-sm break-all">Preserved SOL payment address: {prepared.setup?.payment_address}</p>{prepared.setup?.preserved_records?.length>0&&<p className="text-sm">Profile records preserved: {prepared.setup.preserved_records.join(', ')}.</p>}<p className="text-sm">This one-time transaction pays any record rent and network fee from the current owner wallet and preserves its payment destination.</p><label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)} disabled={busy}/>I reviewed the signer and approve transferring parent-domain control for automatic registration.</label><Button disabled={busy||!accepted||!signTransaction||payer!==prepared.payer} onClick={authorize}>Authorize in parent wallet</Button></>:<Button disabled={busy||!payer||payer!==a.current_owner||!signTransaction} onClick={prepare}>Review parent authorization</Button>}
  </>}
  {transferring&&<p>Finalized confirmation is checked automatically.</p>}
  <Button variant="outline" disabled={busy} onClick={load}>Refresh automation status</Button>
 </section>;
}

export function SNSAdminQueue(){
 const [rows,setRows]=useState([]),[error,setError]=useState(''),[selected,setSelected]=useState('');
 async function load(){try{const data=await api('admin',{});setRows(data.registrations);setError('');}catch(e){setError(e.message);}}
 useEffect(()=>{load();},[]);
 const r=rows.find(r=>r.entity_type+':'+r.entity_id===selected);
 return <section className="space-y-4"><SolanaWalletProvider><AuthorityPanel/></SolanaWalletProvider><h3 className="font-bold">SNS registrations</h3><p className="text-sm">Users register with their own wallet after the one-time authority setup. No per-name administrator approval is required.</p>{error&&<p role="alert">{error}</p>}<select className="w-full border rounded p-2 bg-white text-gray-900" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Select a registration</option>{rows.map(row=><option key={row.entity_type+':'+row.entity_id} value={row.entity_type+':'+row.entity_id}>{row.label}.openTILL.sns — {row.entity_type} — {states[row.status]||row.status}</option>)}</select>{r&&<SNSSubdomainRegistration ownerType={r.entity_type} ownerId={r.entity_id} onUpdate={load}/>}</section>;
}
