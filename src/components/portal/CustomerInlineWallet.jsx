import JupiterQuote from '@/components/smpf/JupiterQuote';
import SignupBonusWalletCard from '@/components/smpf/SignupBonusWalletCard';
import MoonPayRamps from '@/components/payments/MoonPayRamps';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Connection, PublicKey } from '@solana/web3.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Wallet, Send, ArrowDownLeft, Copy, Check, Loader2, Plus, KeyRound, RefreshCw, Link2, ArrowRight, Smartphone, ArrowLeft } from 'lucide-react';
import { openTILL } from '@/api/openTILLClient';
import { listWallets, setSession } from '@/lib/smpfWalletStore';
import { getNetworkRpcList } from '@/lib/smpfRpc';
import { getPrice, WSOL } from '@/lib/smpfPrices';
import { DUC_LOGO_URL } from '@/lib/smpfConstants';
import SendScreen from '@/components/smpf/SendScreen';
import TokensTab from '@/components/smpf/TokensTab';
import {SMPFDispenserPanel} from '@/pages/DUCDispenser';
import AdCampaignPanel from '@/components/advertising/AdCampaignPanel';
import AdPlacement from '@/components/advertising/AdPlacement';
import TokenAvatar from '@/components/smpf/TokenAvatar';
import {SOL_TOKEN_IMAGE} from '@/lib/walletTokenImages';
import GenerationScreen from '@/components/smpf/GenerationScreen';
import BackupScreen from '@/components/smpf/BackupScreen';
import ActivationScreen from '@/components/smpf/ActivationScreen';
import RestoreWallet from '@/components/smpf/RestoreWallet';
import WalletTransferPanel from '@/components/smpf/WalletTransferPanel';
import QRCode from 'qrcode';
import { useToast } from '@/components/ui/use-toast';
import { useConnectedSolanaWallet } from '@/lib/useConnectedSolanaWallet';
import WalletSourceSwitch from '@/components/smpf/WalletSourceSwitch';

export default function CustomerInlineWallet({ customerKey, customerId, sessionPin, boundAddress = '' }) {
  const { toast } = useToast();
  const [walletSettings, setWalletSettings] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [smpfAddress, setSmpfAddress] = useState('');
  const [source, setSource] = useState('smpf');
  const connection = useConnectedSolanaWallet();
  const isSmpf = source === 'smpf';
  const address = isSmpf ? smpfAddress : connection.address;
  const settings = React.useMemo(() => isSmpf ? walletSettings : {...walletSettings, default_network:'mainnet'}, [isSmpf, walletSettings]);
  const [solBalanceAddress, setSolBalanceAddress] = useState('');
  const [ducBalanceAddress, setDucBalanceAddress] = useState('');
  const solRequest = useRef(0), initRequest = useRef(0);
  const [solBalance, setSolBalance] = useState(null);
  const [solUsd, setSolUsd] = useState(null);
  const [ducBalance, setDucBalance] = useState(null);
  const [ducError, setDucError] = useState('');
  const ducRequest = useRef(0), ducAddress = useRef('');
  const [ducLoading, setDucLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [showReceive, setShowReceive] = useState(false);
  const [showSend, setShowSend] = useState(false);
  const [showTokens, setShowTokens] = useState(false);
  const [showDispenser, setShowDispenser] = useState(false);
  const [showAdvertising,setShowAdvertising]=useState(false);
  const [showTransfer,setShowTransfer]=useState(false);
  const wantsRestore=new URLSearchParams(window.location.search).get('wallet')==='restore';
  const requestedAddress=new URLSearchParams(window.location.search).get('address')||undefined;
  const [qr, setQr] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  // Onboarding flow state
  const [showOnboard, setShowOnboard] = useState(wantsRestore);
  const [onboardStep, setOnboardStep] = useState(wantsRestore?'import':'choice'); // choice | generate | backup | activate | import
  const [kp, setKp] = useState(null);
  const restoreHandled = useRef(false);

  const rpc = settings ? getNetworkRpcList(settings)[0] : 'https://api.mainnet-beta.solana.com';
  const network = settings?.default_network || 'mainnet';

  useEffect(() => { init(); return () => { initRequest.current += 1; }; }, [customerKey, customerId, boundAddress]);

  const init = async () => {
    const request = ++initRequest.current;
    setLoading(true);
    setWallet(null);
    setSmpfAddress('');
    try {
      const {data} = await openTILL.functions.invoke('getWalletTokenCatalog',{}).catch(()=>({data:null}));
      if (request !== initRequest.current) return;
      setWalletSettings(data?.catalog || null);

      const localWallets = customerKey ? (await listWallets(customerKey).catch(() => [])).filter(w=>w.user_id===customerKey) : [];
      if (request !== initRequest.current) return;
      // A bound SMPF address never silently switches to a different local key.
      const bound = typeof boundAddress === 'string' ? boundAddress.trim() : '';
      const w = bound ? localWallets.find(item => (item.address || item.public_key) === bound) : localWallets[0];
      setWallet(w || null);
      setSmpfAddress(bound || w?.address || w?.public_key || '');
    } catch (e) {
      console.error('Inline wallet init error:', e);
    } finally {
      if (request === initRequest.current) setLoading(false);
    }
  };

  const refreshBalance = useCallback(async () => {
    const request = ++solRequest.current;
    if (!address) { setRefreshing(false); return; }
    setRefreshing(true);
    try {
      const rpcs = settings ? getNetworkRpcList(settings) : ['https://api.mainnet-beta.solana.com'];
      let bestLamports = -1;
      for (const r of rpcs) {
        try {
          const conn = new Connection(r, 'confirmed');
          const lamports = await conn.getBalance(new PublicKey(address));
          if (lamports > bestLamports) bestLamports = lamports;
        } catch { /* try next */ }
      }
      if (request === solRequest.current && bestLamports >= 0) { setSolBalance(bestLamports / 1e9); setSolBalanceAddress(address); }
    } catch { /* ignore */ }
    if (request === solRequest.current) setRefreshing(false);
  }, [address, settings]);

  const refreshDuc = useCallback(async () => {
    const request = ++ducRequest.current;
    if(ducAddress.current!==address){ducAddress.current=address;setDucBalance(null);}
    if (!address) { setDucBalance(null); setDucLoading(false); return; }
    setDucLoading(true);
    setDucError('');
    try {
      const res = await openTILL.functions.invoke('getDucBalance', { address });
      if(request!==ducRequest.current)return;
      if(!res.data?.success || !Number.isFinite(res.data.ducBalance) || res.data.ducBalance<0)throw Error('Balance unavailable');
      setDucBalance(res.data.ducBalance);
      setDucBalanceAddress(address);
    } catch { if(request===ducRequest.current)setDucError('DUC balance could not be refreshed. Try again.'); }
    finally { if(request===ducRequest.current)setDucLoading(false); }
  }, [address, settings]);
  useEffect(() => {
    setSolBalance(null); setDucBalance(null); setDucError('');
    setShowReceive(false); setShowSend(false); setShowTokens(false);
    setShowDispenser(false); setShowAdvertising(false); setShowTransfer(false);
    setQr(null); setCopied(false);
    return () => { ducRequest.current++; solRequest.current++; };
  }, [source, address]);

  useEffect(() => {
    refreshBalance();
    refreshDuc();
  }, [refreshBalance, refreshDuc]);

  useEffect(() => {
    if (loading || !isSmpf || !wantsRestore || restoreHandled.current) return;
    restoreHandled.current = true;
    if (smpfAddress) setShowTransfer(true);
    else { setOnboardStep('import'); setShowOnboard(true); }
  }, [loading, isSmpf, wantsRestore, smpfAddress]);

  useEffect(() => {
    getPrice(WSOL).then(setSolUsd).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    setQr(null);
    if (showReceive && address) {
      QRCode.toDataURL(address, { width: 240, margin: 1 }).then(url => { if (active) setQr({address,url}); }).catch(() => {});
    }
    return () => { active = false; };
  }, [showReceive, address]);

  const handleCopy = () => {
    navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const finishOnboarding = (keypair) => {
    if (keypair?.secretKeyB64) setSession(keypair.secretKeyB64, keypair.address);
    setWallet({ address: keypair?.address || kp?.address });
    setSmpfAddress(keypair?.address || kp?.address);
    setShowOnboard(false);
    setOnboardStep('choice');
    setKp(null);
    toast({ title: 'Wallet ready!', description: 'Your SMPF wallet is now active.' });
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="p-4 flex items-center justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
        </CardContent>
      </Card>
    );
  }

  // No wallet yet — show onboarding entry
  const changeSource = next => {
    if (next !== source) {
      setShowOnboard(false); setKp(null); setOnboardStep('choice');
      setShowReceive(false); setShowSend(false); setShowTokens(false);
      setShowDispenser(false); setShowAdvertising(false); setShowTransfer(false);
      setQr(null); setCopied(false);
    }
    setSource(next);
  };
  const sourceSwitch = <WalletSourceSwitch value={source} onChange={changeSource} smpfAddress={smpfAddress} connection={connection} />;
  const displayedSolBalance = solBalanceAddress === address ? solBalance : null;
  const displayedDucBalance = ducBalanceAddress === address ? ducBalance : null;

  if (!address) {
    return (
      <>
        {sourceSwitch}
        {isSmpf ? <Card className="border-purple-200 bg-gradient-to-br from-purple-50 to-blue-50">
          <CardContent className="p-4">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-lg bg-purple-100 flex items-center justify-center">
                <Wallet className="w-5 h-5 text-purple-600" />
              </div>
              <div>
                <p className="font-semibold text-gray-900">{isSmpf ? 'SMPF Wallet' : 'Connected wallet'}</p>
                <p className="text-xs text-gray-500">Your personal $DUC & Solana wallet</p>
              </div>
            </div>
            <p className="text-sm text-gray-600 mb-4">
              Create a custom $DUC, SMPF, or TILL vanity address — or import an existing wallet.
            </p>
            <Button className="w-full bg-gradient-to-r from-purple-600 to-blue-600" onClick={() => setShowOnboard(true)}>
              <Plus className="w-4 h-4 mr-2" /> Set Up Wallet
            </Button>
          </CardContent>
        </Card> : <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">Connect your Solana wallet above to view its balances and receive address.</p>}

        <Dialog open={isSmpf && showOnboard} onOpenChange={(open) => { if (!open) { setOnboardStep('choice'); setKp(null); } setShowOnboard(open); }}>
          <DialogContent className="max-w-lg bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 border-white/20">
            <div className="space-y-6">
              {onboardStep !== 'choice' && (
                <Button variant="ghost" className="text-white/60 hover:text-white" onClick={() => setOnboardStep('choice')}>
                  <ArrowLeft className="w-4 h-4 mr-2" /> Start over
                </Button>
              )}

              {onboardStep === 'choice' && (
                <div className="space-y-5">
                  <div className="text-center">
                    <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-yellow-500 to-orange-600 flex items-center justify-center mb-3">
                      <Wallet className="w-7 h-7 text-white" />
                    </div>
                    <h2 className="text-xl font-bold text-white">Choose your wallet</h2>
                    <p className="text-white/60 text-sm mt-1">
                      Create a custom $DUC, SMPF, or TILL address — or a standard Solana keypair.
                    </p>
                  </div>

                  <button
                    onClick={() => setOnboardStep('generate')}
                    className="w-full text-left p-5 rounded-xl bg-gradient-to-r from-emerald-500/20 to-emerald-600/10 border-2 border-emerald-400/50 hover:border-emerald-400 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-emerald-500/30 flex items-center justify-center">
                        <Plus className="w-5 h-5 text-emerald-300" />
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-white font-bold">Create My SMPF Wallet</span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-200 font-semibold">Recommended</span>
                        </div>
                        <p className="text-white/60 text-xs mt-1">Choose a custom address with a backup file, or Standard with 12 recovery words.</p>
                      </div>
                      <ArrowRight className="w-5 h-5 text-white/60" />
                    </div>
                  </button>

                  <button
                    onClick={() => setOnboardStep('import')}
                    className="w-full text-left p-5 rounded-xl bg-gradient-to-r from-indigo-500/20 to-purple-600/10 border-2 border-indigo-400/40 hover:border-indigo-400 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-indigo-500/30 flex items-center justify-center">
                        <Smartphone className="w-5 h-5 text-indigo-200" />
                      </div>
                      <div className="flex-1">
                        <span className="text-white font-bold">Import from Another Device</span>
                        <p className="text-white/60 text-xs mt-1">Use recovery words or an encrypted backup file from your other device.</p>
                      </div>
                      <ArrowRight className="w-5 h-5 text-white/60" />
                    </div>
                  </button>
                </div>
              )}

              {onboardStep === 'generate' && (
                <GenerationScreen
                  onFound={(keypair) => { setKp(keypair); setOnboardStep('backup'); }}
                  onBack={() => setOnboardStep('choice')}
                  currentUserEmail={customerKey}
                />
              )}

              {onboardStep === 'backup' && kp && (
                <BackupScreen
                  mnemonic={kp.mnemonic}
                  secretKeyB64={kp.secretKeyB64}
                  address={kp.address}
                  userId={customerKey}
                  onDone={() => setOnboardStep('activate')}
                  onBack={() => setOnboardStep('generate')}
                />
              )}

              {onboardStep === 'activate' && kp && (
                <ActivationScreen
                  address={kp.address}
                  bonusCustomerId={customerId}
                  bonusPin={sessionPin}
                  bonusSecretKeyB64={kp.secretKeyB64}
                  onOpenWallet={() => finishOnboarding(kp)}
                />
              )}

              {onboardStep === 'import' && (
                <RestoreWallet
                  expectedAddress={requestedAddress}
                  userId={customerKey}
                  onDone={(keypair) => finishOnboarding(keypair)}
                  onBack={() => setOnboardStep('choice')}
                />
              )}
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  const shortAddr = address ? `${address.slice(0, 4)}…${address.slice(-4)}` : '';

  return (
    <>
      {sourceSwitch}
      <Card className="border-purple-200 bg-gradient-to-br from-purple-50 to-blue-50">
        <CardContent className="p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-purple-100 flex items-center justify-center">
                <Wallet className="w-5 h-5 text-purple-600" />
              </div>
              <div>
                <p className="font-semibold text-gray-900">{isSmpf ? 'SMPF Wallet' : 'Connected wallet'}</p>
                <button onClick={handleCopy} className="text-xs text-gray-500 hover:text-gray-700 flex items-center gap-1">
                  {shortAddr} {copied ? <Check className="w-3 h-3 text-green-500" /> : <Copy className="w-3 h-3" />}
                </button>
              </div>
            </div>
            <button onClick={() => { refreshBalance(); refreshDuc(); }} className="p-2 text-gray-400 hover:text-gray-600" title="Refresh">
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between bg-white rounded-lg p-3">
              <div className="flex items-center gap-2">
                <TokenAvatar image={SOL_TOKEN_IMAGE} symbol="SOL" className="h-7 w-7"/>
                <span className="text-sm font-medium text-gray-700">SOL</span>
              </div>
              <div className="text-right">
                <p className="font-bold text-gray-900">{displayedSolBalance !== null ? displayedSolBalance.toFixed(4) : '—'}</p>
                {solUsd && displayedSolBalance !== null && <p className="text-xs text-gray-400">${(displayedSolBalance * solUsd).toFixed(2)}</p>}
              </div>
            </div>

            <div className="flex items-center justify-between bg-white rounded-lg p-3">
              <div className="flex items-center gap-2">
                <img src={DUC_LOGO_URL} alt="$DUC" className="w-7 h-7 rounded-full" />
                <span className="text-sm font-medium text-gray-700">$DUC</span>
              </div>
              <div className="text-right">
                {ducLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <p className="font-bold text-gray-900">{displayedDucBalance===null?'Unavailable':displayedDucBalance.toFixed(2)}</p>}
              </div>
            </div>
          </div>

          {ducError && <p role="status" className="mt-2 text-xs text-amber-800">{ducError}{displayedDucBalance!==null?' Showing the last confirmed balance.':''}</p>}
          {isSmpf && <Button className="w-full mt-3 bg-indigo-600 hover:bg-indigo-500 text-white" onClick={()=>setShowTransfer(true)}>{wallet ? 'Back up / use another device' : 'Restore SMPF wallet on this device'}</Button>}
          <Button variant="outline" className="w-full mt-3" onClick={()=>setShowTokens(true)}>View all tokens</Button>
          {isSmpf && <Button className="w-full mt-3 bg-emerald-700 hover:bg-emerald-800 text-white" disabled={!wallet} onClick={()=>setShowDispenser(true)}>Buy DUC with this wallet</Button>}
          {isSmpf && <Button variant="outline" className="w-full mt-3" onClick={()=>setShowAdvertising(true)}>Advertise with DUC</Button>}
          <div className="grid grid-cols-2 gap-2 mt-3">
            <Button variant="outline" size="sm" onClick={() => setShowReceive(true)}>
              <ArrowDownLeft className="w-4 h-4 mr-1" /> Receive
            </Button>
            <Button variant="outline" size="sm" onClick={() => setShowSend(true)}>
              <Send className="w-4 h-4 mr-1" /> Send
            </Button>
          </div>
        </CardContent>
      </Card>

      {isSmpf && address && network === 'mainnet' && <MoonPayRamps walletAddress={address} customerId={customerId} sessionPin={sessionPin} onBalanceRefresh={async()=>{await Promise.all([refreshDuc(),refreshBalance()]);}}/>}
      {isSmpf && address && network === 'mainnet' && <JupiterQuote key={address} address={address}/>}
      {isSmpf && address && <SignupBonusWalletCard key={customerId + ':' + address} address={address} customerId={customerId} sessionPin={sessionPin} />}
      {address && <AdPlacement placement="wallet"/>}
      <Dialog open={isSmpf && showAdvertising} onOpenChange={setShowAdvertising}><DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto bg-slate-950 border-white/20 text-white"><DialogTitle className="sr-only">Advertise with DUC</DialogTitle>{isSmpf&&showAdvertising&&<AdCampaignPanel embedded customerContext={{customerId,customerKey,sessionPin,walletAddress:address}}/>}</DialogContent></Dialog>
      <Dialog open={isSmpf && showDispenser} onOpenChange={setShowDispenser}><DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto bg-slate-950 border-white/20 text-white"><DialogTitle className="sr-only">Buy DUC with your SMPF wallet</DialogTitle>{isSmpf&&showDispenser&&<SMPFDispenserPanel customerContext={{customerId,customerKey,sessionPin,walletAddress:address}}/>}</DialogContent></Dialog>
      <Dialog open={showTokens} onOpenChange={setShowTokens}><DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto bg-slate-950 border-white/20 text-white"><DialogTitle className="sr-only">Wallet tokens</DialogTitle><TokensTab key={source + ':' + address} address={address} rpc={rpc} settings={settings} ducBalance={displayedDucBalance} ducLoading={ducLoading} onRefreshDuc={refreshDuc}/></DialogContent></Dialog>
      <Dialog open={showReceive} onOpenChange={setShowReceive}>
        <DialogContent>
          <div className="flex flex-col items-center gap-4">
            <DialogTitle className="text-lg font-bold">Receive Solana tokens</DialogTitle>
            {qr?.address === address && <img src={qr.url} alt="Wallet QR" className="w-56 h-56 rounded-lg border" />}
            <div className="w-full">
              <p className="text-sm font-medium text-gray-700 mb-1">Your Wallet Address</p>
              <div className="flex items-center gap-2">
                <input value={address} readOnly className="flex-1 text-xs font-mono px-3 py-2 border rounded-md bg-gray-50" />
                <Button size="icon" variant="outline" onClick={handleCopy}>
                  {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={isSmpf && showTransfer} onOpenChange={setShowTransfer}><DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto bg-slate-900 border-white/20">{isSmpf && <WalletTransferPanel customer address={smpfAddress} userId={customerKey} hasLocalWallet={!!wallet} onRestored={()=>{setShowTransfer(false);init();}}/>}</DialogContent></Dialog>
      <Dialog open={showSend} onOpenChange={setShowSend}>
        <DialogContent className="max-w-md bg-slate-900 border-white/20">
          <DialogTitle className="text-white">Send from {isSmpf ? 'SMPF Wallet' : 'connected wallet'}</DialogTitle>
          {isSmpf && wallet ? <SendScreen
            key={smpfAddress}
            address={address}
            rpc={rpc}
            network={network}
            settings={settings}
            ducBalance={displayedDucBalance}
            onSent={() => { setShowSend(false); refreshBalance(); refreshDuc(); }}
          /> : <div className="space-y-3 text-sm text-white"><p>{isSmpf ? 'Restore this SMPF wallet on this device before sending.' : `Open ${connection.name || 'your connected wallet'} to send SOL or tokens. Review the destination and amount in that wallet.`}</p><p className="break-all font-mono text-xs text-white/70">{address}</p>{isSmpf && <Button onClick={() => { setShowSend(false); setShowTransfer(true); }}>Restore wallet</Button>}</div>}
        </DialogContent>
      </Dialog>
    </>
  );
}
