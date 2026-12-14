import MoonPayRamps from '@/components/payments/MoonPayRamps';
import WalletSourceSwitch from '@/components/smpf/WalletSourceSwitch';
import { useConnectedSolanaWallet } from '@/lib/useConnectedSolanaWallet';
import { walletView, selectSmpfBinding } from '@/lib/walletSource';
import WalletAdvertisements from '@/components/smpf/WalletAdvertisements';
import {verifiedOnrampWallet} from '@/lib/ducOnramp';
import {DUCBalanceValue} from '@/components/shared/DUCPrice';
import WalletTransferPanel from '@/components/smpf/WalletTransferPanel';
import WalletCollectibles from '@/components/smpf/WalletCollectibles';
import WalletChipNFTs from '@/components/smpf/WalletChipNFTs';
import SignupBonusWalletCard from '@/components/smpf/SignupBonusWalletCard';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { createPageUrl } from '@/utils';
import { authDestination } from '@/lib/authDestination';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogAction, AlertDialogCancel } from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2, Lock, LogIn, Wallet, ShieldCheck, Send, ArrowDownLeft, Coins, Cpu, Globe2, KeyRound, Copy, Check, AlertCircle, RefreshCw, History, Rocket, ArrowLeftRight, ExternalLink, LayoutDashboard } from 'lucide-react';
import { Connection, PublicKey } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { getPrice, WSOL } from '@/lib/smpfPrices';
import { getWallet, listWallets, clearAllWallets } from '@/lib/smpfWalletStore';
import { getNetworkRpcList, withTimeout } from '@/lib/smpfRpc';
import { getTokenMeta } from '@/lib/smpfTokenMeta';
import { DUC_LOGO_URL, JUPITER_REFERRAL_LINK } from '@/lib/smpfConstants';

// Import your SMPF sub-components
import PrivateKeyExport from '@/components/smpf/PrivateKeyExport';
import TokensTab from '@/components/smpf/TokensTab';
import TokenAvatar from '@/components/smpf/TokenAvatar';
import {SOL_TOKEN_IMAGE} from '@/lib/walletTokenImages';
import TransactionHistoryTab from '@/components/smpf/TransactionHistoryTab';
import SendScreen from '@/components/smpf/SendScreen';
import DucPresaleCard from '@/components/smpf/DucPresaleCard';
import ConnectRewardsCard from '@/components/smpf/ConnectRewardsCard';
import RestoreFromBackup from '@/components/smpf/RestoreFromBackup';
import ImportKeyScreen from '@/components/smpf/ImportKeyScreen';

export default function SMPFWallet() {
  const [user, setUser] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [smpfAddress, setSmpfAddress] = useState('');
  const [walletSource, setWalletSource] = useState('smpf');
  const connectedWallet = useConnectedSolanaWallet({ enabled: !!user && !user.is_impersonating && !user.demo_session });
  const selectedWallet = walletView({ source: walletSource, smpfAddress, connectedAddress: connectedWallet.address, localWallet: wallet });
  const solAddress = selectedWallet.address;
  const isSmpf = selectedWallet.source === 'smpf';
  const viewKey = `${user?.id || ''}:${walletSource}:${solAddress}`;
  const viewRef = useRef(viewKey);
  const mounted = useRef(true);
  viewRef.current = viewKey;
  const [smpfSettings, setSettings] = useState(null);
  const settings = isSmpf ? smpfSettings : { ...smpfSettings, default_network: 'mainnet' };
  const [loading, setLoading] = useState(true);
  const [solBalanceData, setSolBalance] = useState(null);
  const solBalance = solBalanceData?.view === viewKey ? solBalanceData.value : null;
  const solRequest = useRef(0);
  const [solLoading, setSolLoading] = useState(false);
  const [solUsd, setSolUsd] = useState(null);
  const [solError, setSolError] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [tokenRefresh, setTokenRefresh] = useState(0);
  const [ducBalanceData, setDucBalance] = useState(null);
  const ducBalance = ducBalanceData?.view === viewKey ? ducBalanceData.value : null;
  const [ducLoading, setDucLoading] = useState(false);
  const [ducError, setDucError] = useState('');
  const ducRequest = useRef(0);
  const ducAddress = useRef('');
  const [ducMeta, setDucMeta] = useState(null);
  const [dashboardUrl, setDashboardUrl] = useState(createPageUrl('SystemMenu'));

  // Receive Modal States
  const [isReceiveOpen, setIsReceiveOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isSendOpen, setIsSendOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [isResetDialogOpen, setIsResetDialogOpen] = useState(false);
  const [ackTransferred, setAckTransferred] = useState(false);
  const [ackBackedUp, setAckBackedUp] = useState(false);
  const [ackLiability, setAckLiability] = useState(false);
  const [restoreMethod, setRestoreMethod] = useState('import'); // phrase/key import or legacy backup

  // Open the regeneration warning dialog. The actual wipe happens in performReset
  // only after the user acknowledges the fund-loss / no-liability warnings.
  function handleResetWallet() {
    if (!isSmpf) return;
    setAckTransferred(false);
    setAckBackedUp(false);
    setAckLiability(false);
    setIsResetDialogOpen(true);
  }

  async function performReset() {
    if (!isSmpf) return;
    setResetting(true);
    try {
      await clearAllWallets();
      // Clear the backend wallet binding so the one-per-email check won't block re-onboarding
      await openTILL.auth.updateMe({ wallet_address: null, pos_settings: {} }).catch(() => {});
      window.location.href = createPageUrl('SMPFWalletOnboarding');
    } catch (e) {
      console.error('Wallet reset failed:', e);
      setResetting(false);
      setIsResetDialogOpen(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    initWallet();
    return () => { mounted.current = false; };
  }, []);

  // Fetch live SOL balance. Retries across multiple public RPCs and surfaces an
  // error so the UI can show a retry button instead of silently showing "—".
  const refreshBalance = useCallback(async () => {
    if (!mounted.current || viewKey !== viewRef.current) return;
    const request = ++solRequest.current;
    const selectedView = viewKey;
    if (!solAddress) { setSolLoading(false); return; }
    setSolLoading(true);
    setSolError(null);
    // Use the admin-selected Solana cluster (mainnet / testnet / devnet).
    const rpcs = getNetworkRpcList(settings);
    let bestLamports = -1;
    for (const rpc of rpcs) {
      try {
        const conn = new Connection(rpc, 'confirmed');
        const lamports = await withTimeout(conn.getBalance(new PublicKey(solAddress)), 8000, 'wallet-balance');
        if (request !== solRequest.current || selectedView !== viewRef.current) return;
        if (lamports > bestLamports) bestLamports = lamports;
      } catch (e) {
        console.warn('SOL balance fetch failed on', rpc, e);
      }
    }
    if (request !== solRequest.current || selectedView !== viewRef.current) return;
    if (bestLamports >= 0) {
      setSolBalance({ view: selectedView, value: bestLamports / 1e9 });
      setSolError(null);
    } else {
      setSolError('Unable to fetch balance — public RPC may be rate-limited.');
    }
    setSolLoading(false);
  }, [solAddress, viewKey, settings?.default_network, settings?.rpc_mainnet, settings?.rpc_testnet, settings?.rpc_devnet]);

  // Fetch $DUC (verified mint) balance via a backend function. Browser RPCs
  // can't reliably call getTokenAccountsByOwner (mainnet-beta 403s on Origin,
  // publicnode times out), so the lookup runs server-side where it works.
  const refreshDuc = useCallback(async () => {
    if (!mounted.current || viewKey !== viewRef.current) return;
    const requestId = ++ducRequest.current;
    if (ducAddress.current !== solAddress) {
      ducAddress.current = solAddress;
      setDucBalance(null);
    }
    if (!solAddress) { setDucLoading(false); return; }
    setDucLoading(true);
    setDucError('');
    try {
      // The backend owns the mint configuration; ordinary wallets need no
      // permission to read administrator settings before checking holdings.
      const res = await openTILL.functions.invoke('getDucBalance', { address: solAddress });
      if (requestId !== ducRequest.current || viewKey !== viewRef.current) return;
      const data = res.data || {};
      if (!data.success || !Number.isFinite(data.ducBalance) || data.ducBalance < 0) {
        throw new Error('Balance lookup did not return a valid amount.');
      }
      setDucBalance({ view: viewKey, value: data.ducBalance });
    } catch (error) {
      if (requestId === ducRequest.current && viewKey === viewRef.current) setDucError('Could not refresh DUC balance. Tap refresh to retry.');
    } finally {
      if (requestId === ducRequest.current && viewKey === viewRef.current) setDucLoading(false);
    }
  }, [solAddress, viewKey]);

  useEffect(() => {
    setIsReceiveOpen(false); setIsSendOpen(false); setIsExportOpen(false); setIsResetDialogOpen(false);
    setCopied(false); setSolError(null); setDucError('');
    if (!isSmpf) setActiveTab(current => current === 'keys' ? 'overview' : current);
    return () => { ducRequest.current += 1; solRequest.current += 1; };
  }, [viewKey]);

  function changeWalletSource(source) {
    if (source === walletSource) return;
    connectedWallet.cancel();
    setIsReceiveOpen(false); setIsSendOpen(false); setIsExportOpen(false); setIsResetDialogOpen(false);
    setWalletSource(source);
  }

  // Fetch $DUC token metadata (image/name) for the overview card.
  useEffect(() => {
    const m = settings?.verified_duc_mint;
    if (!m) return;
    getTokenMeta(m, settings).then(setDucMeta).catch(() => {});
  }, [settings?.verified_duc_mint, settings?.default_network]);

  // Initial fetch + re-fetch whenever the address / RPC config changes
  useEffect(() => {
    refreshBalance();
    refreshDuc();
  }, [refreshBalance, refreshDuc]);

  // Auto-refresh balance every 30 seconds
  useEffect(() => {
    if (!solAddress) return;
    const id = setInterval(() => { refreshBalance(); refreshDuc(); }, 30000);
    return () => clearInterval(id);
  }, [refreshBalance, refreshDuc]);

  // Fetch USD price of SOL (auto-refreshed every 60s)
  useEffect(() => {
    let cancelled = false;
    const fetchPrice = () =>
      getPrice(WSOL)
        .then((p) => { if (!cancelled) setSolUsd(p); })
        .catch((e) => console.warn('SOL price fetch failed:', e));
    fetchPrice();
    const id = setInterval(fetchPrice, 60000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  async function initWallet() {
    setLoading(true);
    try {
      // 1. Resolve identity. Prefer a platform session; fall back to a
      // PIN-only merchant session (which has no platform/Google login) so
      // merchants who log in via PIN can still access their non-custodial
      // SMPF wallet without being forced through Google sign-in.
      let currentUser = null;
      try {
        currentUser = await openTILL.auth.me();
      } catch {}
      if (!currentUser) {
        try {
          const pinUser = JSON.parse(localStorage.getItem('pinLoggedInUser') || 'null');
          if (pinUser) {
            currentUser = {
              id: pinUser.id,
              email: pinUser.email || '',
              full_name: pinUser.full_name || '',
              role: pinUser.role || 'merchant_admin',
              merchant_id: pinUser.merchant_id || null,
              dealer_id: pinUser.dealer_id || null,
              wallet_address: null,
            };
          }
        } catch {}
      }
      if (!currentUser) {
        setUser(null);
        setLoading(false);
        return;
      }
      setUser(currentUser);

      setDashboardUrl(authDestination(currentUser));

      // 2. Load global wallet settings & configurations
      const [settingsList,tokenCatalog] = await Promise.all([
        openTILL.entities.DUCWalletSettings.list().catch(() => []),
        openTILL.functions.invoke('getWalletTokenCatalog',{}).then(({data})=>data?.catalog||{}).catch(()=>({})),
      ]);
      const currentSettings = {...settingsList?.[0],...tokenCatalog};
      setSettings(currentSettings);

      // 3. Retrieve local IndexedDB Solana Wallet entries.
      let localWallets = await listWallets(currentUser.id).catch(() => []);
      let boundAddress = selectSmpfBinding(currentUser, localWallets);
      if (!boundAddress && !currentUser.is_impersonating && !currentUser.demo_session) {
        try { const linked = await openTILL.functions.invoke('getDUCOnrampWallet', {}); boundAddress = selectSmpfBinding(currentUser, localWallets, verifiedOnrampWallet(linked.data)); } catch { /* Local recovery remains available. */ }
      }
      localWallets = localWallets.filter(w => w.user_id === currentUser.id || (!w.user_id && w.address === boundAddress));

      // The backend-bound wallet address is the source of truth. A stale local
      // keypair with a DIFFERENT address must never silently override it — that
      // was causing the actual app (different browser origin than the preview)
      // to surface an old wallet instead of the bound one.
      let activeWallet = null;
      setWallet(null);setSmpfAddress('');
      if (boundAddress) {
        activeWallet = (localWallets || []).find((w) => {
          const addr = (w.address || w.public_key || '').trim();
          return addr && addr === boundAddress;
        }) || null;
      }

      // Only if there is no bound address do we fall back to local-keystore selection.
      if (!activeWallet && !boundAddress) {
        activeWallet = localWallets?.[0] || null;
        if (localWallets && localWallets.length > 1) {
          const rpcs = getNetworkRpcList(currentSettings);
          const fetchBalance = async (addr) => {
            let best = -1;
            for (const rpc of rpcs) {
              try {
                const conn = new Connection(rpc, 'confirmed');
                const lam = await conn.getBalance(new PublicKey(addr));
                if (lam > best) best = lam;
              } catch (e) { /* try next rpc */ }
            }
            return best;
          };
          const results = await Promise.all(localWallets.map(async (w) => {
            const addr = w.address || w.public_key;
            if (!addr) return { w, bal: -1 };
            return { w, bal: await fetchBalance(addr) };
          }));
          results.sort((a, b) => b.bal - a.bal);
          if (results[0] && results[0].bal > 0) activeWallet = results[0].w;
        }
      }

      if (activeWallet) {
        setWallet(activeWallet);
        setSmpfAddress(activeWallet.address || activeWallet.public_key || '');
      } else if (boundAddress) {
        // No matching local keypair, but the account has a bound wallet address —
        // use it so balance/history still render. (Private key export won't be
        // available until the wallet is restored from backup on this device.)
        setSmpfAddress(boundAddress);
      }
    } catch (err) {
      console.error('Error initializing openTILL SMPF Wallet:', err);
    } finally {
      setLoading(false);
    }
  }

  async function refreshUser() {
    try {
      const u = await openTILL.auth.me();
      setUser(u);
    } catch {}
  }

  // Handle address copy
  const handleCopyAddress = () => {
    if (solAddress) {
      navigator.clipboard.writeText(solAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <div className="text-center space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-indigo-500 mx-auto" />
          <p className="text-xs text-white/60 font-mono">Loading openTILL SMPF Engine...</p>
        </div>
      </div>
    );
  }

  // Authentication Fallback Screen
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-4">
        <Card className="max-w-md w-full bg-slate-900 border-white/10 text-white text-center p-6 space-y-4">
          <div className="w-12 h-12 bg-indigo-500/10 text-indigo-400 rounded-full flex items-center justify-center mx-auto border border-indigo-500/20">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-xl font-black">Authentication Required</h2>
            <p className="text-white/60 text-xs">
              Please log in with your openTILL account to access your SMPF wallet, tokens, names, and feature Chip NFTs.
            </p>
          </div>
          <Button onClick={() => openTILL.auth.redirectToLogin()} className="w-full bg-indigo-600 hover:bg-indigo-500 font-semibold text-xs">
            <LogIn className="w-4 h-4 mr-2" /> Log In to openTILL
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 md:p-8 space-y-6">
      <div className="max-w-5xl mx-auto space-y-4">
        
        {/* openTILL Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-white/10 pb-4 gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-600/20 border border-indigo-500/40 rounded-xl flex items-center justify-center">
              <Wallet className="w-5 h-5 text-indigo-400" />
            </div>
            <div>
              <h1 className="text-2xl font-black tracking-tight flex items-center gap-2">
                openTILL Wallet
              </h1>
              <p className="text-xs text-white/60 font-mono">Structured Merchant Participation Framework</p>
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            {user.flock_operator && <Button asChild className="bg-teal-700 hover:bg-teal-800 text-white"><a href="/FlockDashboard">Flock dashboard</a></Button>}
            {isSmpf && <Button onClick={()=>setActiveTab('keys')} className="bg-indigo-600 hover:bg-indigo-500 text-white text-sm">Use on another device</Button>}
            <Button
              variant="outline"
              size="sm"
              onClick={() => (window.location.href = dashboardUrl)}
              className="border-white/20 bg-white/5 text-white hover:bg-white/10 text-xs"
            >
              <LayoutDashboard className="w-3.5 h-3.5 mr-1.5" /> Dashboard
            </Button>
            <div className="text-right text-xs">
              <span className="text-white/40 block text-[10px] uppercase tracking-wider">Account</span>
              <span className="font-mono text-indigo-300 font-medium break-all">{user.email}</span>
            </div>
            {(['super_admin','root_admin','admin'].includes(user.role) || user.is_admin) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => (window.location.href = createPageUrl('SMPFWalletAdmin'))}
                className="border-indigo-500/30 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20 text-xs"
              >
                <ShieldCheck className="w-3.5 h-3.5 mr-1.5" /> Admin Panel
              </Button>
            )}
          </div>
        </div>

        <WalletSourceSwitch value={walletSource} onChange={changeWalletSource} smpfAddress={smpfAddress} connection={connectedWallet} disabled={!!user.is_impersonating || !!user.demo_session}/>
        {!solAddress && isSmpf && <div className="rounded-xl border border-indigo-400/30 bg-indigo-500/10 p-5 space-y-3"><p className="text-sm text-slate-200">Create or restore an SMPF wallet for your rewards and feature Chips.</p><Button asChild className="bg-indigo-600 text-white hover:bg-indigo-500"><a href={createPageUrl('SMPFWalletOnboarding')}>Create or restore SMPF wallet</a></Button></div>}

        {/* Main Wallet Tabs */}
        {isSmpf && solAddress && <SignupBonusWalletCard key={viewKey} address={solAddress} />}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          {/* Mobile: dropdown menu */}
          <Select value={activeTab} onValueChange={setActiveTab}>
            <SelectTrigger className="md:hidden w-full bg-slate-900 border-white/10 text-white rounded-xl h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-slate-900 border-white/10 text-white">
              <SelectItem value="overview" className="text-white focus:bg-indigo-600 focus:text-white">Balance</SelectItem>
              <SelectItem value="tokens" className="text-white focus:bg-indigo-600 focus:text-white">Tokens</SelectItem>
              <SelectItem value="collectibles" className="text-white focus:bg-indigo-600 focus:text-white">Names &amp; NFTs</SelectItem>
              <SelectItem value="history" className="text-white focus:bg-indigo-600 focus:text-white">History</SelectItem>
              <SelectItem value="chips" className="text-white focus:bg-indigo-600 focus:text-white">Chips</SelectItem>
              {isSmpf && <SelectItem value="keys" className="text-white focus:bg-indigo-600 focus:text-white">Backup & Devices</SelectItem>}
            </SelectContent>
          </Select>

          {/* Desktop: tab grid */}
          <TabsList className={`hidden md:grid md:grid-cols-3 ${isSmpf ? 'lg:grid-cols-6' : 'lg:grid-cols-5'} h-auto bg-slate-900 border border-white/10 p-1 rounded-xl w-full gap-1`}>
            <TabsTrigger value="overview" className="data-[state=active]:bg-indigo-600 data-[state=active]:text-white text-xs px-3 py-2 flex-1">
              <Wallet className="w-3.5 h-3.5 mr-1.5" /> <span>Balance</span>
            </TabsTrigger>
            <TabsTrigger value="tokens" className="data-[state=active]:bg-indigo-600 data-[state=active]:text-white text-xs px-3 py-2 flex-1">
              <Coins className="w-3.5 h-3.5 mr-1.5" /> <span>Tokens</span>
            </TabsTrigger>
            <TabsTrigger value="collectibles" className="data-[state=active]:bg-indigo-600 data-[state=active]:text-white text-xs px-3 py-2 flex-1">
              <Globe2 className="w-3.5 h-3.5 mr-1.5" /> <span>Names &amp; NFTs</span>
            </TabsTrigger>
            <TabsTrigger value="history" className="data-[state=active]:bg-indigo-600 data-[state=active]:text-white text-xs px-3 py-2 flex-1">
              <History className="w-3.5 h-3.5 mr-1.5" /> <span>History</span>
            </TabsTrigger>
            <TabsTrigger value="chips" className="data-[state=active]:bg-indigo-600 data-[state=active]:text-white text-xs px-3 py-2 flex-1">
              <Cpu className="w-3.5 h-3.5 mr-1.5" /> <span>Chips</span>
            </TabsTrigger>
            {isSmpf && <TabsTrigger value="keys" className="data-[state=active]:bg-indigo-600 data-[state=active]:text-white text-xs px-3 py-2 flex-1">
              <KeyRound className="w-3.5 h-3.5 mr-1.5" /> <span>Backup & Devices</span>
            </TabsTrigger>}
          </TabsList>

          {/* Overview Tab Content */}
          <TabsContent value="overview" className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 items-stretch">
              {/* Balances and account status share a compact desktop row. */}
              <div className="contents">
                <Card className="min-w-0 flex flex-col lg:col-span-2 bg-slate-900 border-white/10 text-white">
                  <CardHeader className="p-4 pb-3">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-xs text-white/60 font-mono uppercase tracking-wider">SOL Balance</CardTitle>
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-white/50 hover:text-white" onClick={refreshBalance} title="Refresh balance">
                        <RefreshCw className={solLoading ? 'w-3.5 h-3.5 animate-spin' : 'w-3.5 h-3.5'} />
                      </Button>
                    </div>
                    <div className="text-3xl font-black font-mono tracking-tight text-white flex items-baseline gap-2">
                      <TokenAvatar image={SOL_TOKEN_IMAGE} symbol="SOL" className="h-9 w-9 self-center"/>
                      {solLoading && solBalance === null ? (
                        <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
                      ) : solBalance !== null ? (
                        solBalance.toFixed(4)
                      ) : (
                        '—'
                      )} <span className="text-xs font-normal text-white/40">SOL</span>
                    </div>
                    {solUsd !== null && solBalance !== null && (
                      <p className="text-xs text-white/50 font-mono">≈ ${(solBalance * solUsd).toFixed(2)} USD</p>
                    )}
                    {solError && (
                      <p className="text-xs text-amber-400 flex items-center gap-1.5 mt-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {solError}
                      </p>
                    )}
                    <p className="text-[10px] text-white/30 font-mono">Auto-refreshes every 30s</p>
                  </CardHeader>
                  <CardContent className="mt-auto flex flex-wrap gap-2 p-4 pt-0">
                    <Button
                      disabled={settings?.is_paused || !solAddress}
                      onClick={() => setIsSendOpen(true)}
                      className="bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold w-full sm:w-auto"
                    >
                      <Send className="w-3.5 h-3.5 mr-1.5" /> Send SOL / Token
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!solAddress}
                      onClick={() => setIsReceiveOpen(true)}
                      className="border-white/10 bg-slate-950 text-white hover:bg-white/5 text-xs font-semibold w-full sm:w-auto"
                    >
                      <ArrowDownLeft className="w-3.5 h-3.5 mr-1.5" /> Receive
                    </Button>
                  </CardContent>
                </Card>

                <Card className="min-w-0 flex flex-col lg:col-span-2 bg-slate-900 border-white/10 text-white">
                  <CardHeader className="flex-1 justify-between gap-2 p-4">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-xs text-white/60 font-mono uppercase tracking-wider">$DUC Balance</CardTitle>
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-white/50 hover:text-white" onClick={refreshDuc} title="Refresh $DUC">
                        <RefreshCw className={ducLoading ? 'w-3.5 h-3.5 animate-spin' : 'w-3.5 h-3.5'} />
                      </Button>
                    </div>
                    <div className="flex items-center gap-3">
                      <img src={DUC_LOGO_URL} alt="$DUC" className="w-10 h-10 rounded-full object-cover border border-indigo-400/40" />
                      <div className="text-3xl font-black font-mono tracking-tight text-white flex items-baseline gap-2">
                        {ducLoading && ducBalance === null ? (
                          <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
                        ) : ducBalance !== null ? (
                          ducBalance.toFixed(2)
                        ) : (
                          '—'
                        )} <span className="text-xs font-normal text-white/40">$DUC</span>
                      </div>
                    </div>
                    {(!settings?.default_network || settings.default_network==='mainnet') && <p className="text-xs text-white/60"><DUCBalanceValue amount={ducBalance}/></p>}
                    {ducError && <p role="alert" className="text-xs text-amber-300 mt-2">{ducError}{ducBalance !== null ? ' Showing the last confirmed balance.' : ''}</p>}
                  </CardHeader>
                </Card>
              </div>

              {/* Rewards and swap occupy the next row instead of a tall sidebar. */}
              <div className="contents">
                <Card className="min-w-0 flex flex-col sm:col-span-2 lg:col-span-2 bg-slate-900 border-white/10 text-white">
                  <CardHeader className="p-4 pb-2">
                    <CardTitle className="text-xs text-white/60 font-mono uppercase tracking-wider">Account Status</CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col justify-between gap-2 text-xs p-4 pt-0">
                    <div className="flex justify-between py-1 border-b border-white/5">
                      <span className="text-white/60">Status:</span>
                      <span className="text-emerald-400 font-semibold">{!solAddress ? 'Not connected' : isSmpf ? 'SMPF wallet' : 'External wallet'}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-white/5 font-mono">
                      <span className="text-white/60">Solana Address:</span>
                      <span className="text-indigo-300 truncate max-w-[120px]" title={solAddress || 'Not initialized'}>
                        {solAddress ? `${solAddress.slice(0, 4)}...${solAddress.slice(-4)}` : 'None'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-white/5">
                      <span className="text-white/60">Network:</span>
                      <span className="text-indigo-300 font-semibold capitalize">{settings?.default_network || 'mainnet'}</span>
                    </div>
                    <div className="flex justify-between py-1">
                      <span className="text-white/60">Wallet:</span>
                      <span className="text-emerald-400 font-semibold">{!solAddress ? 'Not set up' : isSmpf ? (selectedWallet.localWallet ? 'Local keystore' : 'Restore to send') : connectedWallet.name}</span>
                    </div>
                  </CardContent>
                </Card>

                <div className="min-w-0 flex lg:col-span-3">{isSmpf ? <ConnectRewardsCard key={viewKey} stretch user={user} solAddress={solAddress} wallet={selectedWallet.localWallet} onLinked={refreshUser} /> : <Card className="flex-1 bg-slate-900 border-white/10 text-white"><CardHeader className="p-4"><CardTitle className="text-base">Your connected wallet</CardTitle></CardHeader><CardContent className="p-4 pt-0 text-sm text-slate-300 space-y-3"><p>View balances, copy your receiving address and check activity here. Use {connectedWallet.name || 'your wallet app'} to send assets or manage its backup.</p><p>Rewards and feature Chip settings remain with your SMPF wallet.</p></CardContent></Card>}</div>

                {/* Swap on Jupiter (admin referral link) */}
                <Card className="min-w-0 flex flex-col lg:col-span-3 bg-gradient-to-br from-indigo-600/20 to-purple-600/10 border-indigo-500/30 text-white">
                  <CardHeader className="p-4 pb-2">
                    <CardTitle className="text-xs text-white/80 font-mono uppercase tracking-wider flex items-center gap-1.5">
                      <ArrowLeftRight className="w-3.5 h-3.5 text-indigo-300" /> Swap on Jupiter
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col justify-between gap-2 p-4 pt-0">
                    <p className="text-[11px] text-white/60">
                      Trade SOL, USDC, and SPL tokens at the best on-chain rates.
                    </p>
                    <Button
                      asChild
                      className="w-full bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold"
                    >
                      <a href={JUPITER_REFERRAL_LINK} target="_blank" rel="noopener noreferrer">
                        <ArrowLeftRight className="w-3.5 h-3.5 mr-1.5" /> Open Jupiter Swap
                        <ExternalLink className="w-3 h-3 ml-1.5 opacity-70" />
                      </a>
                    </Button>
                  </CardContent>
                </Card>
              </div>
            </div>
            {new URLSearchParams(window.location.search).get('moonpay_return')==='1'&&<p className="rounded-lg border border-indigo-300/30 bg-indigo-950 p-3 text-sm text-indigo-100">Welcome back from MoonPay. Wallet balances refresh here. Confirm DUC arrived, then return to your checkout and request a fresh order quote. This return does not mean an order was paid.</p>}
          </TabsContent>

          <TabsContent value="tokens">
            {solAddress ? (
              <TokensTab
                key={viewKey}
                address={solAddress}
                rpc={settings?.default_network === 'devnet' ? settings?.rpc_devnet : settings?.rpc_mainnet}
                settings={settings}
                refreshTrigger={tokenRefresh}
                ducBalance={ducBalance}
                ducLoading={ducLoading}
                onRefreshDuc={refreshDuc}
              />
            ) : (
              <Card className="bg-slate-900 border-white/10 text-white">
                <CardContent className="p-6 text-center text-xs text-white/60">
                  No Solana address found. Onboard a wallet to view token balances.
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="history">
            {solAddress ? (
              <TransactionHistoryTab key={viewKey} address={solAddress} settings={settings} />
            ) : (
              <Card className="bg-slate-900 border-white/10 text-white">
                <CardContent className="p-6 text-center text-xs text-white/60">
                  No Solana address found. Onboard a wallet to view transaction history.
                </CardContent>
              </Card>
            )}
          </TabsContent>

          {isSmpf && <TabsContent value="keys" className="space-y-5">
            <WalletTransferPanel key={viewKey} address={smpfAddress} hasLocalWallet={!!selectedWallet.localWallet} onRestored={()=>initWallet()}/>
            <Card className="bg-slate-900 border-white/10 text-white">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-purple-400" /> Private Key Export
                </CardTitle>
                <CardDescription className="text-white/60 text-xs">
                  Decrypt and export your wallet's Ed25519 private key as base58 for import into Solflare, Jupiter, or another compatible Solana wallet.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Button
                  onClick={() => setIsExportOpen(true)}
                  disabled={!selectedWallet.localWallet}
                  className="bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold"
                >
                  <KeyRound className="w-3.5 h-3.5 mr-1.5" /> Export Private Key
                </Button>
                <div className="pt-2 border-t border-white/10">
                  <p className="text-[11px] text-white/50 mb-2">
                    Keep your existing backup and recovery words. Only reset after you have independently secured access to your wallet and funds.
                  </p>
                  <Button
                    onClick={handleResetWallet}
                    disabled={resetting}
                    variant="destructive"
                    className="text-xs font-semibold"
                  >
                    {resetting ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <AlertCircle className="w-3.5 h-3.5 mr-1.5" />}
                    Reset &amp; Regenerate Wallet
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>}

          <TabsContent value="collectibles">
            <WalletCollectibles key={viewKey} address={solAddress} user={user} network={settings?.default_network || 'mainnet'} onLinked={refreshUser} onLinkSolana={() => setActiveTab('overview')} />
          </TabsContent>
          <TabsContent value="chips">
            <WalletChipNFTs key={viewKey} address={solAddress} user={user} network={settings?.default_network || 'mainnet'} />
          </TabsContent>
        </Tabs>

        {isSmpf && <section aria-label="Wallet funding options" className={'grid grid-cols-1 gap-4 items-stretch '+(solAddress && !user?.is_impersonating && !user?.demo_session && (!settings?.default_network || settings.default_network==='mainnet') ? 'lg:grid-cols-2' : '')}>
          <div className="min-w-0 flex"><DucPresaleCard compact /></div>
          {solAddress && !user?.is_impersonating && !user?.demo_session && (!settings?.default_network || settings.default_network==='mainnet') && (
            <div className="min-w-0 flex"><MoonPayRamps compact walletAddress={solAddress} onBalanceRefresh={async()=>{await Promise.all([refreshDuc(),refreshBalance()]);setTokenRefresh(n=>n+1);}}/></div>
          )}
        </section>}
        <WalletAdvertisements user={user}/>

        {/* Receive Assets Modal */}
        <Dialog open={isReceiveOpen} onOpenChange={setIsReceiveOpen}>
          <DialogContent className="bg-slate-900 border-white/10 text-white max-w-sm rounded-xl">
            <DialogHeader>
              <DialogTitle className="text-lg font-black flex items-center gap-2">
                <ArrowDownLeft className="w-5 h-5 text-indigo-400" /> Receive Assets
              </DialogTitle>
              <DialogDescription className="text-white/60 text-xs">
                Scan or copy your Solana public address to receive SOL, $DUC, or whitelisted tokens.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              {solAddress ? (
                <>
                  <div className="p-3 bg-slate-950 border border-white/10 rounded-lg text-center space-y-2">
                    <span className="text-[10px] text-white/40 font-mono uppercase tracking-wider block">Your Solana Public Key</span>
                    <p className="font-mono text-xs text-indigo-300 break-all select-all px-2">{solAddress}</p>
                  </div>

                  <Button onClick={handleCopyAddress} className="w-full bg-indigo-600 hover:bg-indigo-500 font-semibold text-xs">
                    {copied ? <Check className="w-4 h-4 mr-2 text-emerald-300" /> : <Copy className="w-4 h-4 mr-2" />}
                    {copied ? 'Copied Address!' : 'Copy Solana Address'}
                  </Button>
                </>
              ) : (
                <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-300 text-xs space-y-3 text-center">
                  <AlertCircle className="w-5 h-5 mx-auto text-amber-400" />
                  <p>No active Solana keypair found in local storage for this user.</p>
                  <Button
                    onClick={() => (window.location.href = createPageUrl('SMPFWalletOnboarding'))}
                    className="w-full bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs"
                  >
                    Generate / Onboard Solana Wallet
                  </Button>
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* Send Assets Modal */}
        <Dialog open={isSendOpen} onOpenChange={setIsSendOpen}>
          <DialogContent className="bg-slate-900 border-white/10 text-white max-w-md rounded-xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="text-lg font-black flex items-center gap-2">
                <Send className="w-5 h-5 text-indigo-400" /> Send Assets
              </DialogTitle>
              <DialogDescription className="text-white/60 text-xs">
                {isSmpf ? 'Transfer SOL or SPL tokens from your SMPF wallet.' : 'Send from your connected wallet app.'}
              </DialogDescription>
            </DialogHeader>
            {!isSmpf ? <div className="space-y-3 text-sm text-slate-200"><p>Open {connectedWallet.name || 'your connected wallet'} and use its Send action. Review the recipient, asset and amount there.</p><p className="break-all font-mono text-xs text-indigo-200">Connected address: {solAddress || 'Disconnected'}</p><p>This view does not unlock your SMPF wallet or request its password.</p></div> : selectedWallet.localWallet && solAddress ? (
              <SendScreen
                key={viewKey}
                address={solAddress}
                rpc={getNetworkRpcList(settings)[0] || 'https://api.mainnet-beta.solana.com'}
                network={settings?.default_network || 'mainnet'}
                settings={settings}
                ducBalance={ducBalance}
                onSent={() => {
                  if (!mounted.current || viewKey !== viewRef.current) return;
                  refreshBalance();
                  refreshDuc();
                  setTokenRefresh((n) => n + 1);
                  // RPCs can lag a few seconds behind confirmation — re-fetch so the
                  // balance reflects the just-confirmed transfer.
                  setTimeout(() => { if (mounted.current && viewKey === viewRef.current) { refreshBalance(); refreshDuc(); setTokenRefresh((n) => n + 1); } }, 3000);
                }}
              />
            ) : (
              <div className="space-y-4">
                <div className="flex gap-2 p-1 bg-slate-950 rounded-lg border border-white/10">
                  <button
                    onClick={() => setRestoreMethod('backup')}
                    className={`flex-1 text-xs font-semibold py-2 rounded-md transition-colors ${restoreMethod === 'backup' ? 'bg-indigo-600 text-white' : 'text-white/60 hover:text-white'}`}
                  >
                    Backup File
                  </button>
                  <button
                    onClick={() => setRestoreMethod('import')}
                    className={`flex-1 text-xs font-semibold py-2 rounded-md transition-colors ${restoreMethod === 'import' ? 'bg-indigo-600 text-white' : 'text-white/60 hover:text-white'}`}
                  >
                    Recovery Words / Key
                  </button>
                </div>
                {restoreMethod === 'backup' ? (
                  <RestoreFromBackup
                    expectedAddress={solAddress}
                    onRestored={() => initWallet()}
                  />
                ) : (
                  <ImportKeyScreen
                    expectedAddress={solAddress}
                    onDone={() => initWallet()}
                    onBack={() => setRestoreMethod('backup')}
                  />
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Private Key Export Modal */}
        {isSmpf && isExportOpen && selectedWallet.localWallet && (
          <PrivateKeyExport
            wallet={{ address: solAddress }}
            onClose={() => setIsExportOpen(false)}
          />
        )}

        {/* Regenerate Wallet Warning Dialog */}
        <AlertDialog
          open={isResetDialogOpen}
          onOpenChange={(open) => {
            setIsResetDialogOpen(open);
            if (!open) {
              setAckTransferred(false);
              setAckBackedUp(false);
              setAckLiability(false);
            }
          }}
        >
          <AlertDialogContent className="bg-slate-900 border-red-500/30 text-white max-w-lg">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-lg font-black flex items-center gap-2 text-red-400">
                <AlertCircle className="w-5 h-5" /> Regenerate Wallet Keypair
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-3 text-xs text-white/70">
                  <p>Regenerating creates a brand-new Solana wallet and permanently deletes the current keypair from this device.</p>
                  <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 space-y-2 text-red-200">
                    <p className="font-bold uppercase tracking-wide">Warning — possible loss of funds</p>
                    <p>If you have <span className="font-bold">not transferred your funds</span> out of the current wallet, or <span className="font-bold">backed up your private key</span>, you will lose access to all assets in the current wallet <span className="font-bold">permanently</span>.</p>
                    <p className="text-red-300/90">openTILL cannot recover lost funds. We have <span className="font-bold">no liability</span> and cannot help recover assets from a discarded wallet.</p>
                  </div>
                  <p className="text-white/50">Please confirm all of the following before continuing:</p>
                  <div className="space-y-2">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox checked={ackTransferred} onCheckedChange={setAckTransferred} className="mt-0.5 border-white/30 data-[state=checked]:bg-red-600 data-[state=checked]:border-red-600" />
                      <span>I have transferred all funds out of my current wallet (or it has a zero balance).</span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox checked={ackBackedUp} onCheckedChange={setAckBackedUp} className="mt-0.5 border-white/30 data-[state=checked]:bg-red-600 data-[state=checked]:border-red-600" />
                      <span>I have backed up my current private key / encrypted backup file.</span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <Checkbox checked={ackLiability} onCheckedChange={setAckLiability} className="mt-0.5 border-white/30 data-[state=checked]:bg-red-600 data-[state=checked]:border-red-600" />
                      <span>I understand openTILL has no liability and cannot help recover any assets left in the old wallet.</span>
                    </label>
                  </div>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="border-white/10 text-white hover:bg-white/5">Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={!ackTransferred || !ackBackedUp || !ackLiability || resetting}
                onClick={(e) => { e.preventDefault(); performReset(); }}
                className="bg-red-600 hover:bg-red-500 text-white disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {resetting ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <AlertCircle className="w-4 h-4 mr-1.5" />}
                I understand — Regenerate Wallet
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

      </div>
    </div>
  );
}
