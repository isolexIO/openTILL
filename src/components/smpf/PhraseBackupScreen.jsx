import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { encryptWallet, b64ToBuf } from '@/lib/smpfCrypto';
import { walletFromPhrase } from '@/lib/smpfRecovery';
import { saveWallet, getCurrentUserId } from '@/lib/smpfWalletStore';

export default function PhraseBackupScreen({ mnemonic, secretKeyB64, address, userId, onDone, onBack }) {
  const [step, setStep] = useState('write');
  const [answers, setAnswers] = useState(['', '', '']);
  const [positions] = useState(() => {
    const result = new Set();
    while (result.size < 3) result.add(crypto.getRandomValues(new Uint32Array(1))[0] % 12);
    return [...result].sort((a,b) => a-b);
  });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const words = mnemonic.split(' ');
  function checkWords() {
    if (!positions.every((pos, i) => answers[i].trim().toLowerCase() === words[pos])) {
      setError('Those words do not match. Check your written copy and try again.');
      return;
    }
    setError(''); setAnswers(['', '', '']); setStep('password');
  }
  async function finish() {
    if (busy) return;
    setError('');
    if (password.length < 8) return setError('Use at least 8 characters for your device password.');
    if (password !== confirm) return setError('Passwords do not match.');
    setBusy(true);
    let recovered;
    let original;
    try {
      recovered = await walletFromPhrase(mnemonic, address);
      original = b64ToBuf(secretKeyB64);
      if (recovered.address !== address || recovered.secretKeyB64 !== secretKeyB64) throw new Error('Recovery check failed. Please start again.');
      const backup = await encryptWallet(original, password, address);
      const uid = userId !== undefined ? userId : await getCurrentUserId();
      await saveWallet(address, backup, uid);
      setPassword(''); setConfirm('');
      onDone();
    } catch {
      setError('Could not save your wallet on this device. Please try again.');
    } finally {
      recovered?.secretBytes.fill(0); original?.fill(0); setBusy(false);
    }
  }
  return <div className="space-y-5 text-white">
    <h2 className="text-2xl font-bold">{step === 'write' ? 'Write down your 12 recovery words' : step === 'check' ? 'Check your written copy' : 'Set a device password'}</h2>
    {step === 'write' && <>
      <p className="text-white/70">Write these words on paper in this order and keep them somewhere private. These words restore your wallet if you lose this device.</p>
      <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-900 p-4" data-private="true">{words.map((word,i) => <div key={i} className="rounded bg-white/5 p-2"><span className="text-white/40 mr-2 text-xs">{i+1}.</span>{word}</div>)}</div>
      <p className="text-sm text-amber-200">Anyone with these words can take your funds. Never share them. openTILL cannot recover them for you.</p>
      <Button className="w-full" onClick={() => setStep('check')}>I wrote down my words</Button>
    </>}
    {step === 'check' && <>
      <p className="text-white/70">Enter these three words from your paper copy.</p>
      {positions.map((pos,i) => <label key={pos} className="block">Word {pos+1}<Input aria-label={`Word ${pos+1}`} value={answers[i]} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={e => setAnswers(v => v.map((x,j) => j===i ? e.target.value : x))} className="bg-slate-900 text-white" /></label>)}
      <Button className="w-full" onClick={checkWords}>Confirm words</Button>
      <Button variant="ghost" onClick={() => { setAnswers(['','','']); setError(''); setStep('write'); }}>Show my words again</Button>
    </>}
    {step === 'password' && <>
      <p className="text-white/70">This password unlocks your wallet on this device. On a new device, use your recovery words and choose a new password. No backup file is needed.</p>
      <label className="block">Device password<Input aria-label="Device password" type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className="bg-slate-900 text-white" /></label>
      <label className="block">Confirm password<Input aria-label="Confirm password" type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className="bg-slate-900 text-white" /></label>
      <Button className="w-full" disabled={busy || password.length < 8 || password !== confirm} onClick={finish}>{busy ? 'Saving…' : 'Finish wallet setup'}</Button>
    </>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
    <Button variant="ghost" disabled={busy} onClick={onBack}>Back</Button>
  </div>;
}
