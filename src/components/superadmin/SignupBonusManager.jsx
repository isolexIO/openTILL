import { Transaction } from '@solana/web3.js';
import { useWallet } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import SolanaWalletProvider from '@/components/auth/SolanaWalletProvider';
import { useEffect,useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
const labels={customers:'Customers',merchants:'Merchants',ambassadors:'Ambassadors',builders:'Builders'};
function SignupBonusPanel(){
 const { publicKey, connected, signTransaction } = useWallet();
 const [budget,setBudget]=useState(''),[feeSol,setFeeSol]=useState('0.02');
 const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const load=()=>openTILL.signupBonus.admin().then(setData).catch(()=>setError('Unable to load signup bonus settings.'));
 useEffect(()=>{load();},[]);
 async function save(){setBusy(true);setError('');setNotice('');try{await openTILL.signupBonus.save({enabled:data.enabled,dailyBudget:data.dailyBudget,groups:data.groups.map(g=>({...g,enabled:!!g.enabled}))});await load();setNotice('Signup bonus settings saved. Enabled offers appear beside the corresponding homepage groups.');}catch(e){setError(e.message);}finally{setBusy(false);}}
 async function authorize(){
  if(!publicKey||publicKey.toBase58()!==data?.vault||!signTransaction){setError('Connect the configured DUC vault wallet.');return;}
  setBusy(true);setError('');setNotice('Review the bonus spending cap and SOL fee allocation in your vault wallet.');
  try{
   const prepared=await openTILL.signupBonus.authorizeVault({signer:publicKey.toBase58(),budget,feeSol});
   const tx=Transaction.from(Uint8Array.from(atob(prepared.transaction),c=>c.charCodeAt(0)));
   if(tx.feePayer?.toBase58()!==publicKey.toBase58())throw Error('Vault wallet changed. Prepare a new authorization.');
   const signed=await signTransaction(tx),transaction=btoa(Array.from(signed.serialize(),byte=>String.fromCharCode(byte)).join(''));
   let result=await openTILL.signupBonus.submitVaultAuthorization({id:prepared.id,transaction});
   for(let attempt=0;result.status==='submitted'&&attempt<15;attempt++){await new Promise(resolve=>setTimeout(resolve,2000));result=await openTILL.signupBonus.vaultAuthorizationStatus(prepared.id);}
   if(result.status==='applied')setNotice('Vault bonus budget authorized. Set group amounts and daily cap, then enable automatic signup bonuses and save.');
   else setNotice('Vault authorization status: '+result.status+'. Check its transaction before approving another budget.');
   await load();
  }catch(e){setError(e.message||'Vault authorization did not complete.');}finally{setBusy(false);}
 }

 return <section className="space-y-5 text-slate-900 dark:text-white"><h3 className="text-xl font-bold">$DUC wallet signup bonuses</h3><p className="text-sm">One on-chain signup bonus per verified account identity and wallet, across all groups. Creating another wallet or changing groups does not reset eligibility. Existing accounts may receive their first bonus when they initiate and prove ownership of an SMPF wallet.</p>
 {error&&<p role="alert" className="text-red-600">{error}</p>}{notice&&<p role="status" className="text-green-700 dark:text-green-300">{notice}</p>}
 {!data?<p>Loading…</p>:<>
 <div className="rounded-xl border bg-white p-5 text-slate-900 space-y-3">
 <h4 className="font-semibold">Existing central DUC vault</h4>
 <p className="text-sm">Signup bonuses come from the DUC vault already configured in Vault settings. Sales and bonuses share its existing token inventory and allowance; this approval sets a separate cap for bonus spending without replacing the sales allowance.</p>
 <label className="block text-sm font-medium">Configured DUC vault<Input readOnly value={data.vault||'Set the central vault wallet in Vault settings'} className="mt-1 font-mono" /></label>
 <p className="text-sm break-all">DUC mint: {data.mint}</p>
 <p className="text-sm">Vault balance: {data.funds.vaultBalance||'0'} DUC · Token allowance: {data.funds.allowance||'0'} DUC</p>
 <p className="font-semibold">Remaining vault-authorized bonus budget: {data.authorizedRemaining||'0'} DUC</p>
 <p className="text-sm">Payout fee balance: {data.funds.sol} SOL</p>
 {data.funds.error&&<p className="text-sm text-amber-700">{data.funds.error}</p>}
 <div className="grid sm:grid-cols-2 gap-4"><label className="text-sm font-medium">DUC spending cap to authorize<Input inputMode="decimal" placeholder="e.g. 10000" value={budget} onChange={e=>setBudget(e.target.value)} /></label><label className="text-sm font-medium">SOL for payout fees (from this vault)<Input inputMode="decimal" value={feeSol} onChange={e=>setFeeSol(e.target.value)} /></label></div>
 <p className="text-xs">The vault wallet signs one authorization transaction for this spending cap and fee allocation. DUC stays in the existing vault until a bonus is paid directly to the recipient. The fee allocation funds only transaction fees and recipient token accounts. Use 0 if the payout fee balance is already sufficient.</p>
 <div className="flex flex-wrap gap-3 items-center"><WalletMultiButton /><Button disabled={busy||!connected||publicKey?.toBase58()!==data.vault||!budget} onClick={authorize}>{busy?'Waiting for vault approval…':'Authorize bonus budget from DUC vault'}</Button><Button variant="outline" onClick={load}>Refresh vault status</Button></div>
 </div>
 <div className="rounded-xl border p-5 space-y-4"><label className="flex gap-2 items-center"><input type="checkbox" checked={data.enabled} onChange={e=>setData({...data,enabled:e.target.checked})} />Enable automatic signup bonuses and homepage offers</label><label className="block text-sm font-medium">Daily payout cap (DUC, UTC day)<Input type="text" inputMode="decimal" value={data.dailyBudget} onChange={e=>setData({...data,dailyBudget:e.target.value})} className="mt-1 max-w-xs" /></label><div className="grid sm:grid-cols-2 gap-4">{data.groups.map((group,index)=><div key={group.group_name} className="rounded-lg border p-4 space-y-2"><label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={group.enabled} onChange={e=>setData({...data,groups:data.groups.map((g,i)=>i===index?{...g,enabled:e.target.checked}:g)})} />{labels[group.group_name]}</label><label className="block text-sm">Signup bonus (DUC)<Input inputMode="decimal" value={group.amount} onChange={e=>setData({...data,groups:data.groups.map((g,i)=>i===index?{...g,amount:e.target.value}:g)})} /></label><p className="text-xs">Hero: {Number(group.amount)>0?`${Number(group.amount).toLocaleString()} DUC signup bonus`:'No bonus indicator'}</p></div>)}</div><p className="text-xs">Amounts are net DUC delivered; the vault covers token transfer fees. Pausing prevents new awards and unsigned payouts. Already signed or broadcast transactions may still complete. Increasing an amount does not re-award previous recipients.</p><Button disabled={busy} onClick={save}>{busy?'Saving…':'Save signup bonuses'}</Button></div>
 <div className="rounded-xl border p-5 space-y-3"><h4 className="font-semibold">Recent bonus payouts</h4><p className="text-sm">{data.stats.total||0} total · {data.stats.paid||0} paid · {data.stats.pending||0} pending</p><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{['Group','Wallet','DUC','Status','Transfer'].map(t=><th className="p-2" key={t}>{t}</th>)}</tr></thead><tbody>{data.awards.map(a=><tr key={a.id} className="border-t"><td className="p-2">{labels[a.group_name]}</td><td className="p-2 font-mono">{a.wallet_address.slice(0,6)}…{a.wallet_address.slice(-6)}</td><td className="p-2">{a.amount}</td><td className="p-2">{a.status}</td><td className="p-2">{a.signature&&<a className="underline text-blue-600" href={'https://explorer.solana.com/tx/'+encodeURIComponent(a.signature)} target="_blank" rel="noopener noreferrer">Explorer</a>}</td></tr>)}</tbody></table>{!data.awards.length&&<p className="py-2">No bonus payouts yet.</p>}</div></div>
 </>}
 </section>;
}

export default function SignupBonusManager(){return <SolanaWalletProvider autoConnect={false} localStorageKey="opentill-signup-bonus-vault"><SignupBonusPanel /></SolanaWalletProvider>;}
