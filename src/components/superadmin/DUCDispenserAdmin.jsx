import {useDUCMarket} from '@/lib/useDUCMarket';
import {formatDUC, formatUSD} from '@/lib/ducPricing';
import { useEffect, useState } from 'react';
import { Transaction } from '@solana/web3.js';
import { useWallet } from '@solana/wallet-adapter-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

const decodeTransaction = encoded => Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
const encodeTransaction = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));

const formatStat = value => Number(value||0).toLocaleString(undefined,{maximumFractionDigits:2});

const api = async (path, method = 'GET', body) => {
  const token = localStorage.getItem('opentill_access_token');
  const response = await fetch(`/api/duc-dispenser${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Dispenser request failed'); return data;
};

function AdminPanel() {
  const {market} = useDUCMarket();
  const { publicKey, connected, signTransaction } = useWallet();
  const [config,setConfig] = useState(null), [accounts,setAccounts] = useState([]), [inventoryError,setInventoryError] = useState(''), [source,setSource] = useState(''), [allowance,setAllowance] = useState(''), [bonus,setBonus] = useState('0'), [enabled,setEnabled] = useState(false), [stats,setStats] = useState(null), [feed,setFeed] = useState(true), [busy,setBusy] = useState(false), [status,setStatus] = useState('');
  async function load() { const c=await api('');setConfig(c);setBonus(String(c.bonusPercent||0));setEnabled(Boolean(c.configured_enabled ?? c.enabled));setFeed(Boolean(c.liveFeed));try{const i=await api('/accounts');const list=i.accounts||[];setAccounts(list);setInventoryError('');setSource(prev=>list.some(a=>a.address===prev)?prev:(list[0]?.address||''));setAllowance(prev=>prev||(list[0]?.balance||''));}catch(e){setAccounts([]);setSource('');setInventoryError(e.message||'Unable to load DUC token accounts');}try{setStats(await api('/stats'));}catch{setStats(null);} }
  useEffect(()=>{load().catch(e=>setStatus(e.message));},[]);
  async function authorize() { if(!publicKey||!signTransaction||publicKey.toBase58()!==config?.vault) return setStatus('Connect the configured central DUC Vault wallet.');setBusy(true);try{if(!config?.delegate)await api('/admin/provision','POST',{});const d=await api('/admin/authorize','POST',{signer:publicKey.toBase58(),source,amount:allowance});const tx=Transaction.from(decodeTransaction(d.transaction));const signed=await signTransaction(tx);const result=await api('/admin/authorize/submit','POST',{transaction:encodeTransaction(signed.serialize()),lastValidBlockHeight:d.lastValidBlockHeight});setStatus(`Inventory authorized: ${d.amount} DUC. Tx: ${result.signature}`);await load();}catch(e){setStatus(e.message);}finally{setBusy(false);} }
  async function save() { setBusy(true);try{const result=await api('/admin','PUT',{bonus_percent:Number(bonus),enabled,live_feed:feed});setStatus(result.warning||(result.enabled?'Dispenser is live.':'Dispenser settings saved.'));await load();}catch(e){setStatus(e.message);}finally{setBusy(false);} }
  return <Card><CardHeader><CardTitle>DUC dispenser settings</CardTitle><CardDescription>Use the existing central DUC Vault wallet for the entire sale. Buyers pay USDC to this wallet, and purchased DUC plus bonuses come from its token account. No second vault wallet or customer account is required.</CardDescription></CardHeader><CardContent className="space-y-5">
    {stats&&<div className="space-y-3 rounded-lg border p-4"><h3 className="font-semibold">Dispenser sales statistics</h3><div className="grid gap-3 sm:grid-cols-4"><div><p className="text-xs text-muted-foreground">Completed sales</p><p className="text-lg font-semibold">{formatStat(stats.sales)}</p></div><div><p className="text-xs text-muted-foreground">USDC collected</p><p className="text-lg font-semibold">{formatStat(stats.usdc)} USDC</p></div><div><p className="text-xs text-muted-foreground">DUC sold</p><p className="text-lg font-semibold">{formatStat(stats.duc)} DUC</p></div><div><p className="text-xs text-muted-foreground">Bonus distributed</p><p className="text-lg font-semibold">{formatStat(stats.bonus)} DUC</p></div></div><p className="text-xs text-muted-foreground">Last 24 hours: {formatStat(stats.sales_24h)} sales · {formatStat(stats.usdc_24h)} USDC · {formatStat(stats.duc_24h)} DUC · {formatStat(stats.bonus_24h)} bonus DUC</p></div>}
    <div className="grid gap-4 sm:grid-cols-2"><div><Label>Latest available CoinGecko rate</Label><p className="mt-2 font-semibold">{market ? `${formatDUC(1/Number(market.usd_per_duc))} DUC / USD` : 'Price unavailable'}</p>{market&&<p className="text-sm">1 DUC ≈ {formatUSD(market.usd_per_duc)} USD</p>}<p className="mt-1 text-xs text-muted-foreground">The last verified CoinGecko price stays in use. Updates are checked every 30 seconds, subject to provider rate limits. Each payment quote remains time-limited.</p></div><div><Label>Purchase bonus (%)</Label><Input type="number" min="0" max="10000" step="any" value={bonus} onChange={e=>setBonus(e.target.value)}/></div></div>
    <div className="flex flex-wrap items-center gap-6"><label className="flex items-center gap-3"><Switch checked={enabled} onCheckedChange={setEnabled}/><span>Enable public sales</span></label><label className="flex items-center gap-3"><Switch checked={feed} onCheckedChange={setFeed}/><span>Show live sale feed</span></label></div>
    <div className="space-y-3 rounded-lg border p-4"><h3 className="font-semibold">Connected vault wallet</h3><p className="break-all text-xs text-muted-foreground">Configured vault: {config?.vault||'Set the central vault wallet above first'}</p>
      {!config?.vault?<p className="text-sm text-amber-600">The configured vault address did not load. Refresh vault data or check the settings request below.</p>:connected&&publicKey?.toBase58()===config.vault?<p className="text-sm text-emerald-600">The configured vault wallet is connected.</p>:<p className="text-sm text-amber-600">Connect the configured wallet in the Vault Wallet tab. This tab uses that same connection.</p>}<Button variant="ghost" size="sm" disabled={busy} onClick={()=>load().catch(e=>setStatus(e.message))}>Refresh vault data</Button>
      <p className="text-xs text-muted-foreground">Vault DUC account and authorization</p>{accounts.length===1?<p className="break-all rounded border p-2 text-xs">{accounts[0].address} · Balance {accounts[0].balance} DUC · Allowance {accounts[0].allowance} DUC</p>:accounts.length>1?<select value={source} onChange={e=>setSource(e.target.value)} className="w-full rounded border bg-background p-2">{accounts.map(a=><option key={a.address} value={a.address}>{a.address} · Balance {a.balance} DUC · Allowance {a.allowance} DUC</option>)}</select>:<p className="text-sm text-amber-600">{inventoryError?`Could not load vault token accounts: ${inventoryError}`:'No DUC token account was found for the configured vault wallet.'}</p>}<Input type="number" min="0.000001" step="any" placeholder="DUC amount to authorize" value={allowance} onChange={e=>setAllowance(e.target.value)}/><Button variant="outline" disabled={busy||!connected||publicKey?.toBase58()!==config?.vault||!source||!allowance} onClick={authorize}>{busy?'Waiting for vault approval…':'Authorize DUC inventory'}</Button>
    </div><Button disabled={busy} onClick={save}>{busy?'Saving…':'Save dispenser settings'}</Button>{status&&<p role="status" className="break-all text-sm">{status}</p>}
  </CardContent></Card>;
}
export default function DUCDispenserAdmin(){return <AdminPanel/>;}
