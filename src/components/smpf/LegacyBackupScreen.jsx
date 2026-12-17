import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Download, ShieldCheck, AlertTriangle, Loader2 } from 'lucide-react';
import { encryptWallet, b64ToBuf, verifyBackupFile } from '@/lib/smpfCrypto';
import { downloadBackup } from '@/lib/smpfDeviceTransfer';
import { isNativeWebShell } from '@/lib/mobileLaunch';
import { saveWallet, getCurrentUserId } from '@/lib/smpfWalletStore';

export default function BackupScreen({ secretKeyB64, address, onDone, onBack, userId }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [prepared, setPrepared] = useState(null);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');


  async function handleEncrypt() {
    setError('');
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('Passwords do not match.');
    if (!acknowledged) return setError('Please acknowledge the backup warning.');
    setBusy(true);
    const secretBytes=b64ToBuf(secretKeyB64);
    try {
      const backup = await encryptWallet(secretBytes, password, address);
      const uid = userId !== undefined ? userId : await getCurrentUserId();
      await saveWallet(address, backup, uid);
      setPrepared(backup);
    } catch (e) {
      setError('Could not create encrypted backup: ' + (e.message || e));
    } finally {
      secretBytes.fill(0);
      setBusy(false);
    }
  }

  function handleDownload() {
    setError('');
    try {
      downloadBackup(prepared, address);
    } catch (e) {
      setError(e.message || 'Could not start the download. Please try again.');
    }
  }

  async function handleVerifyFile(file) {
    setError('');
    setVerified(false);
    if (!file) return;
    setBusy(true);
    let recovered;
    try {
      if (file.size > 65536) throw new Error('Choose the encrypted SMPF backup file smaller than 64 KB.');
      const text = await file.text();
      recovered = await verifyBackupFile(text, password);
      if (recovered.address !== address || recovered.secretKeyB64 !== secretKeyB64) {
        throw new Error('This backup belongs to a different wallet. Select the file you just downloaded.');
      }
      setVerified(true);
    } catch (e) {
      setError('Verification failed: ' + (e.message || e));
    } finally {
      recovered?.secretKey.fill(0);
      setBusy(false);
    }
  }

  const canFinish = prepared && verified && acknowledged;

  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-white">Secure wallet backup</h2>
        <p className="text-white/70 mt-2">
          Because your SMPF address is custom, it cannot always be restored from a standard seed
          phrase. Save this encrypted backup file — it contains your real keypair.
        </p>
      </div>

      <Card className="bg-white/10 backdrop-blur border-white/20">
        <CardContent className="p-6 space-y-4">
          <div>
            <Label className="text-white">Wallet password (min 8 characters)</Label>
            <Input type="password" value={password} disabled={busy} onChange={(e) => { setPassword(e.target.value); setPrepared(null); setVerified(false); }} className="mt-1 bg-white/10 border-white/20 text-white" />
          </div>
          <div>
            <Label className="text-white">Confirm password</Label>
            <Input type="password" value={confirm} disabled={busy} onChange={(e) => { setConfirm(e.target.value); setPrepared(null); setVerified(false); }} className="mt-1 bg-white/10 border-white/20 text-white" />
          </div>

          <label className="flex items-start gap-3 p-3 rounded-lg bg-black/20 cursor-pointer">
            <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-1" />
            <span className="text-sm text-white/80">
              I understand that losing the encrypted backup file <strong>or</strong> my
              wallet password may permanently remove access to my funds.
            </span>
          </label>

          <Button type="button" onClick={prepared ? handleDownload : handleEncrypt} disabled={busy || !acknowledged || !password || password !== confirm} className="w-full bg-white text-purple-700 hover:bg-gray-100">
            {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
            {prepared ? 'Download backup file' : 'Prepare encrypted backup'}
          </Button>

          {prepared && (
            <div className="space-y-3">
              <p role="status" className="text-sm text-white/90">
                {isNativeWebShell()
                  ? 'Tap Download backup file, choose a folder in Android and tap Save. If you cancel, tap Download backup file again.'
                  : 'Download the encrypted backup and keep it in a safe place.'}
              </p>
              <div>
                <Label htmlFor="verify-created-backup" className="text-white">Choose the saved file to verify it on this device</Label>
                <Input
                  id="verify-created-backup"
                  type="file"
                  accept="application/json,.json"
                  disabled={busy}
                  className="mt-1 bg-white/10 border-white/20 text-white file:text-white"
                  onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; handleVerifyFile(file); }}
                />
              </div>
              {verified && (
                <div className="flex items-center gap-2 text-emerald-300 text-sm">
                  <ShieldCheck className="w-4 h-4" /> Verified — your backup can decrypt your wallet.
                </div>
              )}
            </div>
          )}

          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}

          <div className="flex gap-3 pt-2">
            <Button variant="outline" className="flex-1 border-white/30 text-white bg-transparent" onClick={onBack} disabled={busy}>
              Back
            </Button>
            <Button className="flex-1 bg-emerald-500 hover:bg-emerald-600 text-white" onClick={onDone} disabled={!canFinish || busy}>
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ShieldCheck className="w-4 h-4 mr-2" />}
              Activate wallet
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="flex items-start gap-2 p-3 rounded-lg bg-yellow-500/10 border border-yellow-500/30">
        <AlertTriangle className="w-4 h-4 text-yellow-300 shrink-0 mt-0.5" />
        <p className="text-xs text-yellow-100/90">
          Never share this file or your password. openTILL cannot recover them for you.
        </p>
      </div>
    </div>
  );
}
