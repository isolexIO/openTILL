import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Scale, RefreshCw } from 'lucide-react';
import { SCALE_MAX_AGE_MS, weightForProduct } from '@/lib/serialScale';

export default function ScaleReadPanel({ scale, targetUnit, onUse, onReadStart }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!scale.reading) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [scale.reading]);
  const fresh = scale.reading && now >= scale.reading.observedAt && now - scale.reading.observedAt <= SCALE_MAX_AGE_MS;
  let converted = null, conversionError = '';
  if (fresh && targetUnit) {
    try { converted = weightForProduct(scale.reading, targetUnit, now); }
    catch (error) { conversionError = error.message; }
  }
  return <section className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-gray-900" aria-label="Connected scale">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold"><Scale className="h-4 w-4"/>Brecknell 6700U scale</h3><span className="text-xs">{scale.connected ? 'Serial port open' : 'Not connected'}</span></div>
    <p className="text-xs">NCI-SCP01 via USB virtual COM or RS232. Zero/tare the scale itself, place the item, then read its stable weight.</p>
    {!scale.supported && <p className="text-sm">Direct scale input needs desktop Chrome or Edge over HTTPS. Manual weight entry remains available.</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => {onReadStart?.(); void scale.read();}} disabled={!scale.supported || scale.busy}>{scale.busy && <RefreshCw className="mr-2 h-4 w-4 animate-spin"/>}{scale.busy ? 'Reading scale…' : scale.connected ? 'Read weight' : 'Connect & read scale'}</Button>
      {(scale.connected || scale.busy) && <Button type="button" size="sm" variant="ghost" onClick={scale.disconnect}>Disconnect</Button>}
    </div>
    {scale.error && <p role="alert" className="text-sm text-red-800">{scale.error}</p>}
    {scale.reading && <div aria-live="polite" className="space-y-2">
      <p className="text-lg font-bold">{scale.reading.weight} {scale.reading.unit} <span className="text-xs font-normal">{scale.reading.net ? 'net' : 'gross'} · {fresh ? 'stable' : 'expired — read again'}</span></p>
      {converted !== null && <p className="text-xs">Product weight: {converted} {targetUnit}</p>}
      {conversionError && <p role="alert" className="text-sm text-red-800">{conversionError}</p>}
      {onUse && <Button type="button" size="sm" disabled={!fresh || converted === null || scale.busy || !scale.connected} onClick={() => onUse(scale.reading)}>Use this weight</Button>}
    </div>}
  </section>;
}
