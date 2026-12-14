import { useState } from 'react';
import nacl from 'tweetnacl';
import { Keypair } from '@solana/web3.js';
import { openTILL } from '@/api/openTILLClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Gift, Loader2, CheckCircle2, Link2, AlertCircle } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { getWallet } from '@/lib/smpfWalletStore';
import { selectSmpfBinding } from '@/lib/walletSource';
import { decryptWallet, b64ToBuf } from '@/lib/smpfCrypto';

export default function ConnectRewardsCard({ user, solAddress, wallet, onLinked, stretch = false }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [showInput, setShowInput] = useState(false);
  const { toast } = useToast();

  const boundAddress = selectSmpfBinding(user);
  const isBound = !!boundAddress && boundAddress === solAddress;
  const otherBound = !!boundAddress && !!solAddress && boundAddress !== solAddress;

  async function handleConnect() {
    if (!password) {
      toast({ title: 'Wallet password required', variant: 'destructive' });
      return;
    }
    if (!wallet || !solAddress) {
      toast({ title: 'No local wallet', description: 'Create or restore your SMPF wallet on this device first.', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const stored = await getWallet(solAddress);
      if (!stored) throw new Error('Wallet backup not found on this device.');
      let recovered;
      try {
        recovered = await decryptWallet(stored.backup, password);
      } catch {
        throw new Error('Incorrect wallet password.');
      }
      if (recovered.address !== solAddress) throw new Error('Backup does not match this wallet.');

      const kp = Keypair.fromSecretKey(b64ToBuf(recovered.secretKeyB64));
      const challenge = await openTILL.auth.createWalletChallenge({ address: solAddress, purpose: 'link' });
      const message = challenge.message;
      const messageBytes = new TextEncoder().encode(message);
      const signature = nacl.sign.detached(messageBytes, kp.secretKey);

      const { data } = await openTILL.functions.invoke('linkWalletToUser', {
        wallet_address: solAddress,
        wallet_type: 'smpf',
        signature_data: { signature: Array.from(signature), nonce: challenge.nonce },
      });

      if (!data.success) throw new Error(data.error || 'Failed to connect wallet');

      toast({ title: 'Connected for rewards', description: 'Your SMPF wallet is now linked for $DUC reward payouts.', className: 'bg-emerald-500 text-white' });
      setPassword('');
      setShowInput(false);
      if (typeof onLinked === 'function') onLinked();
    } catch (e) {
      toast({ title: 'Connection failed', description: e.message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={(stretch ? 'min-w-0 flex flex-1 flex-col ' : '')+'bg-gradient-to-br from-emerald-600/20 to-teal-600/10 border-emerald-500/30 text-white'}>
      <CardHeader className="pb-2">
        <CardTitle className="text-xs text-white/80 font-mono uppercase tracking-wider flex items-center gap-1.5">
          <Gift className="w-3.5 h-3.5 text-emerald-300" /> Rewards Payout Wallet
        </CardTitle>
      </CardHeader>
      <CardContent className={stretch ? 'flex flex-1 flex-col justify-center gap-3' : 'space-y-3'}>
        {isBound ? (
          <div className="flex items-start gap-2 text-sm">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span className="text-white/90">This SMPF wallet is linked for $DUC rewards.</span>
          </div>
        ) : otherBound ? (
          <div className="flex items-start gap-2 text-xs">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span className="text-white/80">
              A different SMPF wallet is linked ({boundAddress.slice(0, 6)}…{boundAddress.slice(-4)}). Restore the linked wallet or contact support before changing it.
            </span>
          </div>
        ) : !wallet ? (
          <div className="flex items-start gap-2 text-xs">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span className="text-white/80">Restore your SMPF wallet on this device to connect it for reward payouts.</span>
          </div>
        ) : (
          <>
            <p className="text-[11px] text-white/60">
              Linking adds this SMPF wallet as a sign-in option and sets it as your Solana payout wallet. Check the address before you confirm.
            </p>
            <p className="break-all font-mono text-xs text-white/90" translate="no">{solAddress}</p>
            {!showInput ? (
              <Button onClick={() => setShowInput(true)} className="w-full bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold">
                <Link2 className="w-3.5 h-3.5 mr-1.5" /> Connect for Rewards
              </Button>
            ) : (
              <div className="space-y-2">
                <div>
                  <Label className="text-white text-xs">Wallet password</Label>
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter wallet password"
                    className="bg-white/10 border-white/20 text-white text-sm"
                    onKeyDown={(e) => e.key === 'Enter' && handleConnect()}
                  />
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => { setShowInput(false); setPassword(''); }} className="border-white/20 text-white hover:bg-white/10 text-xs flex-1">
                    Cancel
                  </Button>
                  <Button onClick={handleConnect} disabled={busy} className="bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold flex-1">
                    {busy ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5 mr-1.5" />}
                    {busy ? 'Connecting…' : 'Confirm'}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
