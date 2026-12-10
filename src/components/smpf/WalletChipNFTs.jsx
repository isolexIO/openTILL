import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Cpu, ExternalLink, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { openTILL } from '@/api/openTILLClient';
import { chipArtworkUrl, chipLicenseState, CHIP_LICENSE_LABELS, shortWalletAddress, walletChipLicenses } from '@/lib/walletCollectibles';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

const merchantRoles = new Set(['merchant_owner', 'merchant_admin', 'merchant_manager', 'staff', 'employee', 'cashier', 'manager', 'kitchen']);
const panel = 'bg-slate-900 border-white/10 text-white';

function ChipNFTCard({ item }) {
  const [imageFailed, setImageFailed] = useState(false);
  const image = chipArtworkUrl(item.image), state = chipLicenseState(item), active = state === 'active';
  const extension = item.activation_type === 'builder_extension';
  const features = extension ? [] : Array.isArray(item.features) ? item.features.filter(value => typeof value === 'string') : [];
  const date = item.ends_at && Number.isFinite(Date.parse(item.ends_at)) ? new Date(item.ends_at).toLocaleDateString() : null;
  useEffect(() => { setImageFailed(false); }, [image]);
  return <article className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-slate-900">
    <div className="flex h-36 items-center justify-center border-b border-white/10 bg-gradient-to-br from-indigo-500/15 via-slate-900 to-cyan-500/10 p-4">
      {image && !imageFailed ? <img src={image} alt="" className="h-full w-full object-contain" onError={() => setImageFailed(true)} /> : <Cpu className="h-16 w-16 text-cyan-300" aria-hidden="true" />}
    </div>
    <div className="flex flex-1 flex-col gap-3 p-4">
      <h3 className="break-words text-lg font-semibold text-white">{item.name || item.chip_id.replaceAll('_', ' ')}</h3>
      <span className={`self-start rounded-full border px-3 py-1 text-xs font-medium ${active ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-100'}`}>{CHIP_LICENSE_LABELS[state]}</span>
      {extension && <p className="text-sm leading-relaxed text-slate-300">Builder extension license{active ? ' active' : ''}. External application setup may still be required.</p>}
      {item.reason && !active && <p className="text-sm leading-relaxed text-slate-300">{item.reason}</p>}
      {features.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label="Chip features">{features.map(feature => <li key={feature} className="rounded-md bg-white/5 px-2 py-1 text-xs text-slate-200">{feature.replaceAll('_', ' ')}</li>)}</ul>}
      {date && <p className="text-sm text-slate-300">{state === 'expired' ? 'Access ended' : 'Access through'} {date}</p>}
      {item.ownership_verified === true && <p className="flex items-center gap-1.5 text-xs text-emerald-300"><ShieldCheck className="h-4 w-4" aria-hidden="true" />NFT ownership verified</p>}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
        <a href={'/ChipDetail?id=' + encodeURIComponent(item.chip_id)} className="text-sm font-semibold text-cyan-300 hover:text-cyan-100">{state === 'expired' ? 'Renew Chip' : state === 'pending' ? 'Finish purchase' : 'View Chip'} →</a>
        {typeof item.mint === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(item.mint) && <a href={'https://explorer.solana.com/address/' + encodeURIComponent(item.mint)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white" title={item.mint}>NFT <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>}
      </div>
    </div>
  </article>;
}

export default function WalletChipNFTs({ address, user, network = 'mainnet' }) {
  const [items, setItems] = useState([]), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const generation = useRef(0);
  const isMainnet = !network || network === 'mainnet' || network === 'mainnet-beta';
  const eligible = merchantRoles.has(user?.role) && !user?.is_impersonating && !user?.demo_session;
  const load = useCallback(async () => {
    const request = ++generation.current;
    if (!eligible || !address || !isMainnet) { setLoading(false); setItems([]); return; }
    setLoading(true); setError('');
    try {
      const result = await openTILL.chipPurchaseFeatures();
      if (request !== generation.current) return;
      if (!Array.isArray(result.items)) throw new Error('Invalid license response');
      setItems(walletChipLicenses(result.items, address));
    } catch {
      if (request === generation.current) { setItems([]); setError('Chip ownership and activation could not be verified. Refresh to retry.'); }
    } finally { if (request === generation.current) setLoading(false); }
  }, [address, eligible, isMainnet, user?.id]);
  useEffect(() => {
    setItems([]); load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    return () => { generation.current += 1; clearInterval(timer); };
  }, [load]);

  return <section className="space-y-4" aria-label="Chip NFT licenses">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-bold">Feature Chip NFTs</h2><p className="mt-1 text-sm text-slate-300">Merchant licenses held by {shortWalletAddress(address) || 'your SMPF wallet'}.</p></div>
      {eligible && address && isMainnet && <Button variant="outline" className="border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white" disabled={loading} onClick={load}><RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />Check activation</Button>}
    </div>
    <Card className={panel}><CardContent className="space-y-3 p-4 text-sm leading-relaxed text-slate-300">
      <p>Verified Chip purchases activate the matching features for the purchasing merchant. Recurring Chips need an active subscription, and payment gateways still require their own setup and approval.</p>
      <p>Included core Chips are available without an NFT and appear in your Motherboard. This wallet section shows only wallet-held Chip licenses.</p>
      <a href="/Marketplace" className="inline-flex font-semibold text-cyan-300 hover:text-cyan-100">Explore feature Chips →</a>
    </CardContent></Card>
    {!isMainnet ? <p className="rounded-lg border border-white/10 p-5 text-sm text-slate-300">Feature Chip licenses use Solana mainnet. Switch to mainnet to check them.</p>
      : !eligible ? <p className="rounded-lg border border-white/10 p-5 text-sm text-slate-300">Open your merchant account to see its POS feature licenses. Chip access is tied to the purchasing merchant; receiving a transferred NFT does not activate a different merchant account.</p>
      : !address ? <p className="rounded-lg border border-white/10 p-5 text-sm text-slate-300">Create or restore your SMPF wallet to view its feature Chip NFTs.</p>
      : error ? <p role="alert" className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100">{error}</p>
      : loading && !items.length ? <p role="status" className="flex items-center gap-2 p-4 text-sm text-slate-300"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Verifying Chip ownership and feature access…</p>
      : items.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{items.map(item => <ChipNFTCard key={item.id} item={item} />)}</div>
      : <p className="rounded-lg border border-dashed border-white/15 p-5 text-sm text-slate-300">No feature Chip purchases for this merchant are linked to this wallet. Your Chips will appear here after purchase, along with their verified activation status.</p>}
  </section>;
}
