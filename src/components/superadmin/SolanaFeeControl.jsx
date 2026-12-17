import {useEffect,useState} from 'react';
import {Switch} from '@/components/ui/switch';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {openTILL} from '@/api/openTILLClient';

export default function SolanaFeeControl(){
  const [saved,setSaved]=useState(null);
  const [enabled,setEnabled]=useState(false);
  const [rate,setRate]=useState('');
  const [wallet,setWallet]=useState('');
  const [confirmed,setConfirmed]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const bps=/^(?:[0-9]|10)(?:\.[0-9]{1,2})?$/.test(rate)?Math.round(Number(rate)*100):NaN;
  const valid=Number.isInteger(bps)&&bps>=0&&bps<=1000&&(!enabled||(bps>0&&wallet.length>=32&&confirmed===wallet));
  function populate(value){
    setSaved(value);setEnabled(value.enabled);
    setRate((value.fee_bps/100).toFixed(2));setWallet(value.wallet);setConfirmed('');
  }
  async function load(){
    setBusy(true);setError('');setNotice('');
    try{populate((await openTILL.functions.invoke('getSolanaPayFee')).data.config);}
    catch{setError('Could not load the current fee. Check your Super Admin session and reload.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{load();},[]);
  async function save(event){
    event.preventDefault();
    if(busy||!saved||!valid)return;
    setBusy(true);setError('');setNotice('');
    try{
      const {data}=await openTILL.functions.invoke('saveSolanaPayFee',{version:saved.version,enabled,fee_bps:bps,wallet});
      populate(data.config);
      setNotice(data.config.enabled?'Fee saved for new quotes.':'Fee turned off for new quotes.');
    }catch(e){setError(e.message||'Unable to save. Reload and confirm the current fee.');}
    finally{setBusy(false);}
  }
  return <section className="rounded-xl border bg-white p-5 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-bold">Solana Pay platform fee</h2>
      {saved&&<span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-800">{saved.enabled?'Saved rate '+(saved.fee_bps/100).toFixed(2)+'%':'Off'}</span>}
    </div>
    <p className="mt-2 text-sm">Customers pay this percentage on top of the USD order or invoice total, including taxes and tips. One wallet approval sends the sale to the merchant and the fee to openTILL in the same asset. The fee is separate from card commissions.</p>
    {saved&&<form onSubmit={save} className="mt-4 space-y-4">
      <label className="flex items-center gap-3 text-sm font-semibold"><Switch disabled={busy} checked={enabled} onCheckedChange={setEnabled} aria-label="Charge a Solana Pay platform fee"/>Charge a customer platform fee</label>
      <div className="grid items-end gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <label className="text-sm font-semibold">Rate (%)<Input inputMode="decimal" value={rate} disabled={busy} onChange={e=>setRate(e.target.value)} /></label>
        <label className="min-w-0 text-sm font-semibold">Platform receiving wallet<Input className="font-mono text-xs" autoComplete="off" value={wallet} disabled={busy} onChange={e=>{setWallet(e.target.value.trim());setConfirmed('');}} placeholder="Solana public address"/></label>
      </div>
      <p className="text-sm">Use 0.01% to 10.00%. Enter a separate, funded mainnet wallet you control. Use its public address only. The wallet receives SOL, USDC, USDT, DUC and supported custom tokens.</p>
      {enabled&&<label className="block text-sm font-semibold">Confirm the public receiving address<Input className="font-mono text-xs" autoComplete="off" value={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.value.trim())}/>{confirmed&&confirmed!==wallet&&<span role="alert">The addresses differ.</span>}</label>}
      {enabled&&bps>0&&bps<=1000&&<p className="rounded-lg bg-indigo-50 p-3 text-sm text-indigo-950">On a $100.00 order, the customer pays {usd(10000+bps)}. The merchant receives $100.00 and openTILL receives {usd(bps)} in the payment token. Network, account creation and token transfer costs may also apply.</p>}
      <p className="text-xs">Fees round to the nearest cent. Existing quotes keep their terms until expiry. Confirm the fee is permitted and disclosed wherever you offer it before enabling it globally.</p>
      <Button type="submit" disabled={busy||!valid}>{busy?'Saving…':enabled?'Save and enable fee':'Save with fee off'}</Button>
    </form>}
    {!saved&&busy&&<p role="status">Loading fee settings…</p>}
    {notice&&<p role="status" className="mt-2 text-sm">{notice}</p>}
    {error&&<p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-300">{error} <button disabled={busy} className="underline" onClick={load}>Reload settings</button></p>}
  </section>;
}
function usd(cents){return '$'+(cents/100).toFixed(2);}
