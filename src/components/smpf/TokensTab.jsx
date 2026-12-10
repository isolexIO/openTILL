import {DUCBalanceValue} from '@/components/shared/DUCPrice';
import {openTILL} from '@/api/openTILLClient';
import {SUPPORTED_SOLANA_TOKENS} from '../../../shared/supported-solana-tokens.js';
import {walletTokenRows,tokenDisplayAmount} from '../../../shared/wallet-token-list.js';
import {useQuery} from '@tanstack/react-query';
import React, { useState, useEffect, useRef } from 'react';
import { Connection, PublicKey } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getMint, getTokenMetadata, unpackMint } from '@solana/spl-token';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Plus, Loader2, Eye, EyeOff, AlertTriangle, RefreshCw } from 'lucide-react';
import { WSOL, getPrice } from '@/lib/smpfPrices';
import { getNetworkRpcList, withTimeout } from '@/lib/smpfRpc';
import { decodeMetaplexMetadata, getTokenMeta } from '@/lib/smpfTokenMeta';
import { DUC_LOGO_URL } from '@/lib/smpfConstants';
import TokenAvatar from './TokenAvatar';
import {knownWalletToken, SOL_TOKEN_IMAGE} from '@/lib/walletTokenImages';

const HIDDEN_KEY = 'smpf_hidden_tokens';
const CUSTOM_KEY = 'smpf_custom_tokens';
function loadSet(k) { try { const values=JSON.parse(localStorage.getItem(k) || '[]'); return new Set(Array.isArray(values)?values.filter(v=>typeof v==='string'):[]); } catch { return new Set(); } }
function saveSet(k, s) { localStorage.setItem(k, JSON.stringify([...s])); }

const METAPLEX_PROGRAM = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');

async function findCollectibleMints(owned, endpoints) {
  const candidates = [...new Set(owned.filter(row => row.decimals === 0 && row.amount === 1).map(row => row.mint))];
  const collectibles = [];
  for (let offset = 0; offset < candidates.length; offset += 40) {
    const mints = candidates.slice(offset, offset + 40).map(mint => new PublicKey(mint));
    const keys = mints.flatMap(mint => [mint, PublicKey.findProgramAddressSync(
      [new TextEncoder().encode('metadata'), METAPLEX_PROGRAM.toBytes(), mint.toBytes()], METAPLEX_PROGRAM,
    )[0]]);
    for (const endpoint of endpoints) {
      let accounts;
      try {
        accounts = await withTimeout(new Connection(endpoint, 'confirmed').getMultipleAccountsInfo(keys), 4000, 'collectible mints');
      } catch { continue; }
      for (const [index, mint] of mints.entries()) {
        const [mintAccount, metadata] = accounts.slice(index * 2, index * 2 + 2);
        if (!mintAccount || (![TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].some(program => mintAccount.owner.equals(program)))) continue;
        try {
          const state = unpackMint(mint, mintAccount, mintAccount.owner);
          if (!state.isInitialized || state.decimals !== 0 || state.supply !== 1n) continue;
          const embedded = mintAccount.owner.equals(TOKEN_2022_PROGRAM_ID)
            ? await getTokenMetadata({getAccountInfo: async () => mintAccount}, mint, 'confirmed').catch(() => null)
            : null;
          if (decodeMetaplexMetadata(metadata, mint) || embedded?.mint?.equals(mint)) {
            collectibles.push(mint.toBase58());
          }
        } catch { /* Keep unclassified assets visible in Tokens. */ }
      }
      break;
    }
  }
  return collectibles;
}

export default function TokensTab({ address, rpc, settings, refreshTrigger, ducBalance, ducLoading, onRefreshDuc }) {
  const catalog = useQuery({queryKey:['wallet-token-catalog'], queryFn:async()=>{const {data}=await openTILL.functions.invoke('getWalletTokenCatalog',{});if(!data?.success||!data.catalog)throw Error('Token catalog unavailable');return data.catalog;},staleTime:30000,refetchInterval:60000,retry:1});
  const displaySettings = {...settings,...catalog.data};
  const network = displaySettings.default_network || 'mainnet';
  const hiddenKey = network==='mainnet'?HIDDEN_KEY:`${HIDDEN_KEY}_${network}`;
  const customKey = network==='mainnet'?CUSTOM_KEY:`${CUSTOM_KEY}_${network}`;
  const generation=useRef(0);
  const [loaded,setLoaded]=useState(false);
  const [sol, setSol] = useState(null);
  const [solLoading, setSolLoading] = useState(false);
  const [solUsd, setSolUsd] = useState(null);
  const [tokens, setTokens] = useState([]);
  const [hidden, setHidden] = useState(()=>loadSet(hiddenKey));
  const [showHidden, setShowHidden] = useState(false);
  const [customMints, setCustomMints] = useState(()=>loadSet(customKey));
  const [mintInput, setMintInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [addInfo, setAddInfo] = useState(null);
  const [error, setError] = useState('');
  const [meta, setMeta] = useState({});
  const ducMint = displaySettings.verified_duc_mint;
  // Use the admin-selected Solana cluster (mainnet / testnet / devnet).
  const rpcs = getNetworkRpcList(displaySettings);
  const endpoint = rpcs[0];
  const featuredKey = JSON.stringify(displaySettings.approved_token_mints || []);
  const customListKey = JSON.stringify([...customMints]);

  useEffect(()=>{setHidden(loadSet(hiddenKey));setCustomMints(loadSet(customKey));},[hiddenKey,customKey]);
  useEffect(() => { load(); return ()=>{generation.current++;}; }, [endpoint,address,network,ducMint,refreshTrigger,featuredKey,customListKey]);
  async function load() {
    const run=++generation.current, current=()=>run===generation.current;
    setError('');setSol(null);setSolUsd(null);setLoaded(false);setSolLoading(true);
    const initialRows=walletTokenRows({featured:displaySettings.approved_token_mints,custom:[...customMints],network});
    setTokens(initialRows);
    setMeta(Object.fromEntries(initialRows.map(t=>[t.mint,knownWalletToken(t.mint,displaySettings)]).filter(([,m])=>m)));
    const resolveMetadata=async rows=>{for(let i=0;i<rows.length&&current();i+=6)await Promise.all(rows.slice(i,i+6).map(async t=>{try{const m=knownWalletToken(t.mint,displaySettings)||await getTokenMeta(t.mint,displaySettings);if(current()&&m)setMeta(prev=>({...prev,[t.mint]:m}));}catch{}}));};
    const initialMetadata=resolveMetadata(initialRows);
    let owner;try{owner=new PublicKey(address);}catch{setSolLoading(false);return;}
    const balances=async()=>{for(const url of rpcs){try{const value=await withTimeout(new Connection(url,'confirmed').getBalance(owner),8000,'SOL balance');if(current())setSol(value/1e9);return;}catch{}}};
    const solWork=balances().finally(()=>{if(current())setSolLoading(false);});
    let owned=[], complete=false;
    const mainnet=network==='mainnet';
    if(mainnet)try{
      const {data}=await openTILL.functions.invoke('getTokenAccounts',{address});
      if(data?.success&&Array.isArray(data.tokens)){
        owned=data.tokens.map(t=>({mint:t.mint,amount:tokenDisplayAmount(t.balance),decimals:t.decimals,program:t.programId}));
        complete=true;
      }
    }catch{/* Public browser RPCs remain a fallback. */}
    if(!complete)for(const programId of [TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID]){
      let ok=false;
      for(const url of rpcs){try{const result=await withTimeout(new Connection(url,'confirmed').getParsedTokenAccountsByOwner(owner,{programId}),8000,'token accounts');
        owned.push(...result.value.flatMap(acc=>{const info=acc.account.data?.parsed?.info;return info?[{mint:info.mint,amount:tokenDisplayAmount(info.tokenAmount.uiAmountString),decimals:info.tokenAmount.decimals,program:programId.toBase58()}]:[];}));ok=true;break;}catch{}}
      if(!ok){complete=false;break;}complete=true;
    }
    if(mainnet){
      let known=null;
      if(!complete)try{const res=await openTILL.functions.invoke('getSMPFSupportedAssets',{address,network:'mainnet'});known=res.data?.tokens;}catch{}
      for(const token of SUPPORTED_SOLANA_TOKENS){if(!owned.some(t=>t.mint===token.mint)){const found=known?.find(t=>t.mint===token.mint);owned.push(found||{...token,program:TOKEN_PROGRAM_ID.toBase58(),amount:complete?0:null});}}
    }
    if(!current())return;
    const collectibleMints=await findCollectibleMints(owned,rpcs);
    if(!current())return;
    const rows=walletTokenRows({owned,featured:displaySettings.approved_token_mints,custom:[...customMints],network,complete,collectibleMints});
    setLoaded(complete);setTokens(rows);
    if(!complete)setError('Some token balances are unavailable. Unknown balances are not zero. USDC and SKR fallback balances cover associated token accounts only. Refresh to retry.');
    // Keep metadata requests bounded, including featured/custom tokens without an account yet.
    await Promise.all([solWork,initialMetadata,resolveMetadata(rows.filter(t=>!initialRows.some(initial=>initial.mint===t.mint)))]);
    if(mainnet){getPrice(WSOL).then(p=>{if(current())setSolUsd(p);}).catch(()=>{});}
  }

  async function addMint() {
    setError(''); setAddInfo(null);
    let pk; try { pk = new PublicKey(mintInput.trim()); } catch { return setError('Not a valid Solana public key.'); }
    setAdding(true);
    try {
      const conn = new Connection(endpoint, 'confirmed');
      // Validate it is a mint account, not a token account or wallet.
      let mintInfo;
      const owner = await conn.getAccountInfo(pk);
      try { mintInfo = await getMint(conn, pk, 'confirmed', owner?.owner); } catch { throw new Error('Address is not a token mint account.'); }
      const isToken2022 = owner?.owner?.toBase58() === TOKEN_2022_PROGRAM_ID.toBase58();
      const next = new Set(customMints); next.add(pk.toBase58()); setCustomMints(next); saveSet(customKey, next);
      setHidden(prev=>{const nextHidden=new Set(prev);nextHidden.delete(pk.toBase58());saveSet(hiddenKey,nextHidden);return nextHidden;});
      setAddInfo({
        mint: pk.toBase58(),
        decimals: mintInfo.decimals,
        supply: Number(mintInfo.supply) / Math.pow(10, mintInfo.decimals),
        mintAuthority: mintInfo.mintAuthority?.toBase58?.() || null,
        freezeAuthority: mintInfo.freezeAuthority?.toBase58?.() || null,
        program: isToken2022 ? 'Token-2022' : 'SPL Token',
      });
      setMintInput('');
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setAdding(false);
    }
  }

  function toggleHide(mint) {
    setHidden((prev) => { const n = new Set(prev); if (n.has(mint)) n.delete(mint); else n.add(mint); saveSet(hiddenKey, n); return n; });
  }

  const visibleTokens = tokens.filter((t) => showHidden || !hidden.has(t.mint));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-black">Tokens</h1>
        <Button variant="ghost" size="icon" className="h-7 w-7 text-white/50 hover:text-white" onClick={()=>{catalog.refetch();load();onRefreshDuc?.();}} title="Refresh balances">
          <RefreshCw className={ducLoading ? 'w-3.5 h-3.5 animate-spin' : 'w-3.5 h-3.5'} />
        </Button>
      </div>

      {ducMint && (
        <Card className="bg-gradient-to-br from-indigo-600/20 to-purple-600/10 border-indigo-500/30">
          <CardContent className="p-4 space-y-1">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TokenAvatar image={DUC_LOGO_URL} symbol="$DUC" mint={ducMint}/>
                <div>
                  <p className="text-sm font-bold text-white">$DUC</p>
                  <p className="text-[10px] text-white/50">{meta[ducMint]?.name || 'Digital Utility Credit'}</p>
                </div>
              </div>
              <div className="text-right">
                {ducLoading && ducBalance === null ? (
                  <Loader2 className="w-5 h-5 animate-spin text-indigo-300" />
                ) : (
                  <p className="text-xl font-black text-white font-mono">{ducBalance !== null ? Number(ducBalance).toFixed(2) : '—'}</p>
                )}
              </div>
            </div>
            {network==='mainnet' && <p className="text-xs text-white/60"><DUCBalanceValue amount={ducBalance}/></p>}
            <p className="font-mono text-[10px] text-white/40 break-all pt-1">{ducMint}</p>
          </CardContent>
        </Card>
      )}

      {ducMint && !ducLoading && (ducBalance !== null && Number(ducBalance) === 0) && !tokens.some((t) => t.mint === ducMint) && (
        <p className="text-sm text-yellow-200/80">$DUC mint configured but you hold no $DUC yet.</p>
      )}

      <Card className="bg-white/10 border-white/20">
        <CardContent className="p-4 space-y-2">
          <div className="flex items-center justify-between py-2 border-b border-white/10">
            <div className="flex items-center gap-2"><TokenAvatar image={SOL_TOKEN_IMAGE} symbol="SOL"/><span className="text-white">SOL</span></div>
            <div className="text-right">
              <p className="font-bold text-white">{solLoading ? <Loader2 className="w-4 h-4 animate-spin inline" /> : sol !== null ? sol.toFixed(4) : '—'}</p>
              {solUsd !== null && sol !== null && <p className="text-xs text-white/40">≈ ${(sol * solUsd).toFixed(2)}</p>}
            </div>
          </div>

          {visibleTokens.map((t) => {
            const m = meta[t.mint];
            const isDuc = ducMint === t.mint;
            const label = isDuc ? '$DUC' : (m?.symbol || (m?.name ? m.name.slice(0, 12) : null));
            return (
              <div key={t.mint} className="flex items-center justify-between py-2 border-b border-white/10">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <TokenAvatar image={isDuc?DUC_LOGO_URL:m?.image} symbol={label} mint={t.mint}/>
                  <div className="min-w-0">
                    {label ? (
                      <p className="text-sm font-semibold text-white truncate">{label}</p>
                    ) : (
                      <p className="font-mono text-xs break-all text-white">{t.mint}</p>
                    )}
                    <p className="text-[10px] text-white/50 truncate">{t.featured?'Featured · ':t.custom?'Custom · ':''}{t.program === TOKEN_2022_PROGRAM_ID.toBase58() ? 'Token-2022' : t.program ? 'SPL Token' : 'Solana token'}{m?.name && !isDuc ? ` · ${m.name}` : ''}</p>
                    <p className="font-mono text-[9px] text-white/30 break-all truncate">{t.mint}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-right">
                  <div>
                    <span className="text-sm text-white">{t.amount===null||!Number.isFinite(t.amount)?'Unavailable':t.amount.toLocaleString(undefined,{maximumFractionDigits:Math.min(20,t.decimals??6)})}</span>
                    {t.mint === ducMint && network==='mainnet' && <p className="text-xs text-white/60"><DUCBalanceValue amount={t.amount}/></p>}
                  </div>
                  <button onClick={() => toggleHide(t.mint)} aria-label={`${hidden.has(t.mint)?'Show':'Hide'} ${label||t.mint}`} className="text-white/40 hover:text-white/70">
                    {hidden.has(t.mint) ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            );
          })}

          {!visibleTokens.length && <p className="text-sm text-white/40 py-3 text-center">{loaded?'No visible token accounts.':'Loading or unavailable — refresh to retry.'}</p>}
        </CardContent>
      </Card>

      <div className="flex items-center justify-between">
        <Label className="text-white text-sm">Add custom token by mint</Label>
        <button className="text-xs text-emerald-300" onClick={() => setShowHidden((s) => !s)}>{showHidden ? 'Hide hidden assets' : `Show hidden (${hidden.size})`}</button>
      </div>
      <div className="flex gap-2">
        <Input value={mintInput} onChange={(e) => setMintInput(e.target.value)} placeholder="Mint address" className="bg-white/10 border-white/20 text-white font-mono text-sm" />
        <Button onClick={addMint} disabled={adding || !mintInput} className="bg-white text-purple-700 hover:bg-gray-100">
          {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
        </Button>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
      {catalog.isError && <p role="status" className="text-xs text-amber-200">Could not refresh admin-featured tokens. Tap refresh to retry.</p>}
      {addInfo && (
        <Card className="bg-black/30 border-white/20">
          <CardContent className="p-3 text-xs space-y-1">
            <p className="font-mono break-all text-white/80">{addInfo.mint}</p>
            <p>Program: {addInfo.program} · Decimals: {addInfo.decimals}</p>
            <p>Mint authority: {addInfo.mintAuthority || 'none'} · Freeze authority: {addInfo.freezeAuthority || 'none'}</p>
            <p className="text-white/50">Token added to your list. Verify before trusting — never identify a token by symbol alone.</p>
          </CardContent>
        </Card>
      )}
      {showHidden && (
        <div className="flex items-start gap-2 p-2 rounded bg-yellow-500/10 border border-yellow-500/30">
          <AlertTriangle className="w-4 h-4 text-yellow-300 shrink-0 mt-0.5" />
          <p className="text-xs text-yellow-100/90">Hidden assets may include spam or scam tokens. Verify any mint before interacting.</p>
        </div>
      )}
    </div>
  );
}
