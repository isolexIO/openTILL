import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Globe2, Image as ImageIcon, ExternalLink, Link2, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { openTILL } from '@/api/openTILLClient';
import { normalizeTokenMetadataUri } from '../../../shared/token-image-policy.js';
import { fetchOffchainTokenMetadata } from '@/lib/smpfTokenMeta';
import { evmProvider } from '@/lib/evmWallet';
import { collectibleExplorerUrl, shortWalletAddress } from '@/lib/walletCollectibles';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const SNS_NFT_ARTWORK = 'https://dev.sns.id/img/sns-nft-image.png';
const panel = 'bg-slate-900 border-white/10 text-white';
const outlineButton = 'border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white';

function NameCard({ item }) {
  const explorer = collectibleExplorerUrl(item.explorer_url);
  const genericNFT = item.kind === 'solana_nft';
  const snsDomain = item.kind === 'sns_domain' || item.kind === 'sns_nft';
  const Artwork = genericNFT ? ImageIcon : Globe2;
  const providedArtwork = normalizeTokenMetadataUri(item.image_url);
  const officialArtwork = item.kind === 'sns_nft' ? SNS_NFT_ARTWORK : null;
  const metadataUri = normalizeTokenMetadataUri(item.metadata_uri);
  const [resolvedArtwork, setResolvedArtwork] = useState(null);
  const [failedArtwork, setFailedArtwork] = useState(() => new Set());

  const needsArtworkLookup = !!metadataUri && (!providedArtwork || failedArtwork.has(providedArtwork));

  useEffect(() => {
    if (!needsArtworkLookup) return;
    let active = true;
    fetchOffchainTokenMetadata(metadataUri).then(metadata => {
      if (active) setResolvedArtwork({ uri: metadataUri, image: normalizeTokenMetadataUri(metadata?.image) });
    });
    return () => { active = false; };
  }, [metadataUri, needsArtworkLookup]);

  const artworkUrl = [
    providedArtwork,
    resolvedArtwork?.uri === metadataUri ? resolvedArtwork.image : null,
    officialArtwork,
  ].find(url => url && !failedArtwork.has(url));
  return <article className="min-w-0 rounded-xl border border-white/10 bg-slate-950/70 p-4">
    {artworkUrl && <img
      src={artworkUrl}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedArtwork(previous => new Set(previous).add(artworkUrl))}
      className="mb-4 aspect-video w-full rounded-lg border border-white/10 bg-slate-900 object-contain"
    />}
    {!artworkUrl && snsDomain && <div aria-hidden="true" className="mb-4 flex aspect-video items-center justify-center gap-2 rounded-lg border border-cyan-400/20 bg-gradient-to-br from-cyan-950 to-indigo-950 px-4 text-center text-lg font-semibold text-cyan-100">
      <Globe2 className="h-5 w-5 shrink-0" />
      <span className="break-all">{item.name}</span>
    </div>}
    <div className="mb-4 flex items-center justify-between gap-3">
      {!artworkUrl && !snsDomain && <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-cyan-400/20 bg-gradient-to-br from-cyan-500/20 to-indigo-500/20 text-cyan-200"><Artwork className="h-6 w-6" aria-hidden="true" /></div>}
      <span className="ml-auto rounded-full bg-white/10 px-2.5 py-1 text-xs text-slate-200">{item.chain || 'Solana'}</span>
    </div>
    <h3 className="break-words text-lg font-semibold text-white">{item.name}</h3>
    <p className="mt-1 text-sm text-slate-300">{genericNFT ? 'Solana NFT' : item.kind === 'sns_domain' ? 'SNS name' : item.kind === 'sns_nft' ? 'SNS domain NFT' : 'Freename domain NFT'}</p>
    {item.verified === true && <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-300"><ShieldCheck className="h-4 w-4" aria-hidden="true" /> Ownership verified</p>}
    {genericNFT && item.issuer_verified !== true && <p className="mt-2 text-xs leading-relaxed text-slate-400">Issuer not verified. NFT names and metadata do not prove affiliation with a domain provider.</p>}
    {explorer && <a href={explorer} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-cyan-300 hover:text-cyan-100">View on explorer <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>}
  </article>;
}

function NamesSection({ title, subtitle, data, empty, children, checkedAt }) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const complete = data?.status === 'ready';
  const chains = Array.isArray(data?.chains) ? data.chains : [];
  const truncated = data?.truncated || chains.some(chain => chain.truncated);
  const checked = data?.checked_at || checkedAt;
  const checkedText = checked && Number.isFinite(Date.parse(checked)) ? new Date(checked).toLocaleString() : null;
  return <Card className={panel}>
    <CardHeader className="pb-3"><CardTitle className="text-lg">{title}</CardTitle><p className="text-sm leading-relaxed text-slate-300">{subtitle}</p></CardHeader>
    <CardContent className="space-y-4">
      {data?.message && <p role={complete ? 'status' : undefined} className={`rounded-lg border p-3 text-sm leading-relaxed ${complete ? 'border-white/10 bg-white/5 text-slate-300' : 'border-amber-400/20 bg-amber-400/5 text-amber-100'}`}>{data.message}</p>}
      {chains.length > 0 && <ul className="flex flex-wrap gap-2" aria-label="Freename network checks">{chains.map(chain => <li key={chain.chain} className={`rounded-lg border px-3 py-2 text-xs ${chain.status === 'ready' && !chain.truncated ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-200' : 'border-amber-400/20 bg-amber-400/5 text-amber-100'}`}><span className="font-semibold">{chain.chain}</span> · {chain.status === 'ready' ? 'Checked' : chain.status === 'partial' ? 'Partial results' : 'Unavailable'}{chain.truncated ? ' · Limited results' : ''}</li>)}</ul>}
      {truncated && <p role="status" className="rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-amber-100">This view reached its asset limit. Additional holdings may be omitted; check your wallet or its explorer for the complete list.</p>}
      {items.length > 0 && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{items.map(item => <NameCard key={item.id} item={item} />)}</div>}
      {!items.length && complete && !truncated && <p className="rounded-lg border border-dashed border-white/15 p-5 text-sm text-slate-300">{empty}</p>}
      {checkedText && <p className="text-xs text-slate-400">Last checked {checkedText}</p>}
      {children}
    </CardContent>
  </Card>;
}

export default function WalletCollectibles({ address, user, network = 'mainnet', onLinked, onLinkSolana }) {
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [linking, setLinking] = useState(false), [linkError, setLinkError] = useState(''), [linkNotice, setLinkNotice] = useState('');
  const [disconnecting, setDisconnecting] = useState(false), [needsSolanaLink, setNeedsSolanaLink] = useState(false);
  const generation = useRef(0), linkInFlight = useRef(false), mounted = useRef(true);
  const isMainnet = !network || network === 'mainnet' || network === 'mainnet-beta';
  const restricted = !!(user?.is_impersonating || user?.demo_session);
  const load = useCallback(async () => {
    const request = ++generation.current;
    if (!address || !isMainnet || restricted) { setLoading(false); setData(null); return; }
    setLoading(true); setError(''); setNeedsSolanaLink(false);
    try {
      const result = await openTILL.functions.invoke('getWalletCollectibles', { address, network: 'mainnet-beta' });
      if (request !== generation.current) return;
      if (result.data?.success !== true || result.data?.wallet?.solana !== address) throw new Error('Collectible lookup did not match this wallet.');
      setData(result.data);
    } catch (e) {
      if (request === generation.current) {
        const notLinked = e.data?.code === 'WALLET_NOT_LINKED';
        setNeedsSolanaLink(notLinked);
        if (e.status === 401 || e.status === 403) setData(null);
        setError(notLinked ? 'Link this SMPF wallet to your openTILL account first. On the Balance tab, use Connect for Rewards to sign the wallet ownership message.' : 'Names and NFTs could not be refreshed. Try again; an unavailable lookup does not mean your assets are missing.');
      }
    } finally { if (request === generation.current) setLoading(false); }
  }, [address, isMainnet, restricted, user?.id]);

  useEffect(() => {
    setData(null); load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
    return () => { generation.current += 1; clearInterval(timer); };
  }, [load]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  async function linkFreenameWallet() {
    if (linkInFlight.current || restricted) return;
    const provider = evmProvider('metamask');
    if (!provider) { setLinkError('Open this page with MetaMask available to link the EVM wallet holding your Freename NFTs. Your Solana recovery phrase does not control that wallet.'); return; }
    linkInFlight.current = true; setLinking(true); setLinkError(''); setLinkNotice('');
    try {
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      const evmAddress = accounts?.[0]?.toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(evmAddress || '')) throw new Error('Select an EVM wallet account.');
      const challenge = await openTILL.functions.invoke('createCollectibleEvmChallenge', { address: evmAddress });
      const message = challenge.data?.message, nonce = challenge.data?.nonce;
      if (typeof message !== 'string' || !message || typeof nonce !== 'string' || !nonce) throw new Error('The ownership challenge could not be prepared.');
      const before = await provider.request({ method: 'eth_accounts' });
      if (before?.[0]?.toLowerCase() !== evmAddress || !mounted.current) throw new Error('Wallet account changed. Please link again.');
      const hex = '0x' + Array.from(new TextEncoder().encode(message), byte => byte.toString(16).padStart(2, '0')).join('');
      const signature = await provider.request({ method: 'personal_sign', params: [hex, evmAddress] });
      const current = await provider.request({ method: 'eth_accounts' });
      if (current?.[0]?.toLowerCase() !== evmAddress || !mounted.current) throw new Error('Wallet account changed. Please link again.');
      const result = await openTILL.functions.invoke('linkCollectibleEvmWallet', { address: evmAddress, nonce, signature });
      if (!result.data?.success || result.data?.address?.toLowerCase() !== evmAddress) throw new Error('The wallet link was not verified.');
      if (mounted.current) { setLinkNotice('EVM ownership verified. Your Freename holdings will appear below when the network lookup completes.'); await onLinked?.(); await load(); }
    } catch (e) { if (mounted.current) setLinkError(e.code === 4001 ? 'Wallet request declined. You can try again when ready.' : e.message || 'Could not link this EVM wallet.'); }
    finally { linkInFlight.current = false; if (mounted.current) setLinking(false); }
  }

  async function disconnectEvmWallet() {
    if (linkInFlight.current || restricted) return;
    linkInFlight.current = true; setDisconnecting(true); setLinkError(''); setLinkNotice('');
    try {
      const result = await openTILL.functions.invoke('unlinkCollectibleEvmWallet', {});
      if (result.data?.success !== true) throw new Error('The collectible wallet link could not be removed.');
      if (mounted.current) { setData(previous => previous ? { ...previous, wallet: { ...previous.wallet, evm: null }, freename: { status: 'link_required', items: [], message: 'EVM wallet disconnected. Your NFTs remain in that wallet.' } } : previous); await load(); }
    } catch { if (mounted.current) setLinkError('Could not disconnect the EVM display link. Try again.'); }
    finally { linkInFlight.current = false; if (mounted.current) setDisconnecting(false); }
  }

  if (!isMainnet) return <Card className={panel}><CardContent className="p-6 text-sm text-slate-300">SNS and Freename holdings are available on mainnet. Switch the wallet network to mainnet to view them.</CardContent></Card>;
  if (restricted) return <Card className={panel}><CardContent className="p-6 text-sm text-slate-300">Open your own account session to view and link domain wallets. Demo and impersonation sessions cannot link wallets.</CardContent></Card>;
  if (!address) return <Card className={panel}><CardContent className="p-6 text-sm text-slate-300">Create or restore your SMPF wallet, then link it to your account to view its SNS names and domain NFTs.</CardContent></Card>;

  return <section className="space-y-4" aria-label="Wallet names and NFTs">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-bold">Names &amp; NFTs</h2><p className="mt-1 text-sm text-slate-300">Domain ownership for your linked wallets.</p></div>
      <Button variant="outline" className={outlineButton} onClick={load} disabled={loading || linking || disconnecting}><RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />Refresh</Button>
    </div>
    {error && <p role="alert" className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-100">{error}{data ? ' The last successful result is shown below.' : ''}</p>}
    {needsSolanaLink && onLinkSolana && <Button className="bg-indigo-600 text-white hover:bg-indigo-500" onClick={onLinkSolana}><Link2 className="mr-2 h-4 w-4" aria-hidden="true" />Open wallet linking</Button>}
    {data?.truncated && <p role="status" className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-100">Some holdings are omitted because this view reached its asset limit. Use your wallet explorer for a complete list.</p>}
    {loading && !data && <p role="status" className="flex items-center gap-2 p-4 text-sm text-slate-300"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Checking linked wallets…</p>}
    {data && <>
      <NamesSection title="SNS names" subtitle={`Solana wallet ${shortWalletAddress(address)} · Names and tokenized domains are checked on-chain.`} data={data.sns} checkedAt={data.checked_at} empty="No SNS names or tokenized SNS domains were found in this wallet." />
      {data.solana_nfts && <NamesSection title="Solana NFTs" subtitle="Native Solana NFTs held by this wallet, including domains minted on Solana. Ownership and provider identity are shown separately." data={data.solana_nfts} checkedAt={data.checked_at} empty="No supported Solana NFTs were found in this wallet." />}
      <NamesSection title="Freename domains" subtitle={data.wallet.evm ? `Registry-verified domains for EVM wallet ${shortWalletAddress(data.wallet.evm)}. Freename NFTs minted on Solana appear above under Solana NFTs.` : 'Freename NFTs minted on Solana appear above under Solana NFTs. Link an EVM wallet to include its registry-verified domains.'} data={data.freename} empty="No Freename domain NFTs were found on the supported networks for this linked EVM wallet.">
        <div className="flex flex-col items-start gap-3 rounded-xl border border-indigo-400/20 bg-indigo-500/5 p-4">
          <p className="text-sm leading-relaxed text-slate-300">Linking uses a signed ownership message. It does not transfer NFTs, move funds, or change your SMPF Solana wallet.</p>
          {data.wallet.evm && <p className="w-full break-all font-mono text-xs text-indigo-200">{data.wallet.evm}</p>}
          <div className="flex flex-wrap gap-2">
            <Button className="bg-indigo-600 text-white hover:bg-indigo-500" onClick={linkFreenameWallet} disabled={linking || loading || disconnecting}>{linking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Link2 className="mr-2 h-4 w-4" aria-hidden="true" />}{linking ? 'Approve in MetaMask…' : data.wallet.evm ? 'Link another EVM wallet' : 'Link Freename wallet'}</Button>
            {data.wallet.evm && <Button variant="outline" className={outlineButton} onClick={disconnectEvmWallet} disabled={linking || loading || disconnecting}>{disconnecting ? 'Disconnecting…' : 'Disconnect EVM wallet'}</Button>}
          </div>
          {linkError && <p role="alert" className="text-sm text-amber-200">{linkError}</p>}
          {linkNotice && <p role="status" className="text-sm text-emerald-300">{linkNotice}</p>}
        </div>
      </NamesSection>
    </>}
  </section>;
}
