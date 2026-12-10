import React, { useState, useRef, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { validateVanity } from '@/lib/smpfVanity';
import { walletSelectorClass } from './walletStyles';
import {createRecoveryWallet} from '@/lib/smpfRecovery';

export default function GenerationScreen({ onFound, onBack }) {
  const [mode, setMode] = useState('suffix');
  const [value, setValue] = useState('SMPF');
  const [running, setRunning] = useState(false);
  const [tested, setTested] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const workers = useRef([]);
  const generation = useRef(0);
  const started = useRef(0);
  const counts = useRef({});
  function terminate() {
    generation.current++;
    workers.current.forEach(w => w.terminate());
    workers.current = [];
  }
  useEffect(() => () => terminate(), []);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started.current) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);
  async function start() {
    if (running) return;
    setError('');
    try { validateVanity(mode, value); } catch (e) { setError(e.message); return; }
    terminate();
    const run = generation.current;
    counts.current = {}; started.current = Date.now();
    setTested(0); setSeconds(0); setRunning(true);
    if(mode==='none'){
      try{const wallet=await createRecoveryWallet();if(run===generation.current){setRunning(false);onFound(wallet);}}
      catch{if(run===generation.current){setRunning(false);setError('Could not create a recovery wallet. Please try again.');}}
      return;
    }
    const size = mode === 'none' ? 1 : Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
    function fail(message) { if (run !== generation.current) return; terminate(); setRunning(false); setError(message); }
    try {
      for (let i = 0; i < size; i++) {
        const worker = new Worker(new URL('../../workers/smpfWorker.js', import.meta.url), { type: 'module' });
        workers.current.push(worker);
        worker.onmessage = ({ data }) => {
          if (run !== generation.current) return;
          if (data.type === 'progress' || data.type === 'found') {
            counts.current[i] = data.tested;
            setTested(Object.values(counts.current).reduce((a,b) => a+b, 0));
          }
          if (data.type === 'found') {
            terminate(); setRunning(false);
            onFound({ address: data.address, secretKeyB64: data.secretKeyB64 });
          } else if (data.type === 'error') fail(data.error);
        };
        worker.onerror = () => fail('The wallet generator could not run. Please try again.');
        worker.postMessage({ type: 'start', mode, value: mode === 'none' ? '' : value });
      }
    } catch { fail('This browser could not start the wallet generator. Please try again.'); }
  }
  return <div className="space-y-5 text-white">
    <h2 className="text-2xl font-bold">Choose your wallet address</h2>
    <p className="text-white/70">Standard wallets use 12 recovery words. Custom addresses use an encrypted backup file and keep the faster vanity search.</p>
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Address style">
      {[['prefix','Prefix'],['suffix','Suffix'],['none','Standard']].map(([key,label]) => <Button key={key} aria-pressed={mode === key} variant="outline" className={walletSelectorClass(mode === key)} disabled={running} onClick={() => {setMode(key); setError('');}}>{label}</Button>)}
    </div>
    {mode !== 'none' && <div className="space-y-3">
      <p className="text-white/70">Choose how your address {mode === 'prefix' ? 'starts' : 'ends'}. Capitalization matters.</p>
      <div className="grid grid-cols-3 gap-2">{['SMPF','DUC','TiLL'].map(pattern => <Button key={pattern} aria-pressed={value === pattern} variant="outline" className={walletSelectorClass(value === pattern)} disabled={running} onClick={() => {setValue(pattern); setError('');}}>{pattern}</Button>)}</div>
      <label className="block">Your pattern (1–4 characters)<Input aria-label="Vanity pattern" value={value} maxLength={4} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={running} onChange={e => {setValue(e.target.value); setError('');}} className="mt-1 bg-slate-900 text-white" /></label>
      <p className="text-xs text-white/60">TiLL uses a lowercase i because uppercase I cannot appear in a Solana address.</p>
      <p className="text-sm text-amber-200">Custom addresses use the faster keypair generator. Matching is random and can still take time. Keep this search open; a shorter pattern is faster.</p>
    </div>}
    {mode === 'none' && <p className="text-white/70">Create a standard wallet right away with 12 recovery words. You can also save an encrypted backup file later.</p>}
    {running && <div className="rounded-lg bg-indigo-950 p-4 space-y-2" role="status">
      <p>{mode === 'none' ? 'Creating your wallet…' : `Searching for an address ${mode === 'prefix' ? 'starting' : 'ending'} with ${value}…`}</p>
      <p>{tested.toLocaleString()} wallets checked · {seconds}s elapsed</p>
      {seconds > 0 && <p className="text-sm text-white/60">About {Math.round(tested / seconds)} wallets per second. A match is random; there is no guaranteed finish time.</p>}
    </div>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {running ? <Button className="w-full" variant="destructive" onClick={() => {terminate();setRunning(false);}}>Stop search</Button> : <Button className="w-full bg-emerald-600" onClick={start}>{mode === 'none' ? 'Create standard wallet' : 'Generate vanity wallet'}</Button>}
    <Button variant="ghost" disabled={running} onClick={onBack}>Back</Button>
  </div>;
}
