import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Scale } from 'lucide-react';
import ScaleReadPanel from '@/components/pos/ScaleReadPanel';
import useSerialScale from '@/hooks/useSerialScale';
import { SCALE_BAUD_RATES, SCALE_DEFAULTS, scalePortOptions } from '@/lib/serialScale';

export default function ScaleSettingsCard({ value, onSave, scopeKey }) {
  const [draft, setDraft] = useState({...SCALE_DEFAULTS, ...value});
  const [saving, setSaving] = useState(false), [message, setMessage] = useState('');
  const signature = JSON.stringify(value || {});
  useEffect(() => { setDraft({...SCALE_DEFAULTS, ...value}); }, [signature]);
  const scale = useSerialScale(draft, scopeKey);
  const update = patch => { setDraft(current => ({...current, ...patch})); setMessage(''); };
  const save = async () => {
    setSaving(true); setMessage('');
    try {
      scalePortOptions(draft);
      if (await onSave(draft) === false) throw new Error('Scale settings were not saved. Resolve the settings error and retry.');
      setMessage('Scale settings saved. Reload POS, then connect the scale on each register.');
    }
    catch (error) { setMessage(error.message || 'Could not save scale settings.'); }
    finally { setSaving(false); }
  };
  return <Card>
    <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Scale className="h-5 w-5 text-amber-700"/>Scales — sell by weight</CardTitle><CardDescription>Read a Brecknell 6702U, 6710U or 6720U using its documented NCI-SCP01 serial protocol. Connection testing reads the actual device.</CardDescription></CardHeader>
    <CardContent className="space-y-4">
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={draft.enabled === true} onChange={event => update({enabled: event.target.checked})}/>Offer connected-scale input at POS</label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="scale-baud">Baud rate</Label><select id="scale-baud" className="w-full rounded-md border bg-background p-2 text-sm" value={draft.baudRate} onChange={event => update({baudRate:Number(event.target.value)})}>{SCALE_BAUD_RATES.map(rate => <option key={rate} value={rate}>{rate}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="scale-format">Data format</Label><select id="scale-format" className="w-full rounded-md border bg-background p-2 text-sm" value={draft.format} onChange={event => update({format:event.target.value})}><option value="8n1">8 data bits, no parity, 1 stop bit</option><option value="7e1">7 data bits, even parity, 1 stop bit</option><option value="7o1">7 data bits, odd parity, 1 stop bit</option></select></div>
      </div>
      <p className="text-sm text-muted-foreground">Match these values on the scale. Set COM1 (USB) or COM2 (RS232) to SCP01 / NCI, output mode CMD, and LEGACY 0 for the full four-status-byte response. Enable commands from that COM port. LEGACY 1/2 shorten the status and are not supported here. Install its virtual COM driver if needed. Use lb, oz, kg or g; turn off HOLD and count/percent modes.</p>
      <div className="flex flex-wrap gap-3"><Button type="button" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save scale settings'}</Button><a href="https://www.brecknellscales.com/en/wp-content/uploads/sites/10/2022/09/67xx-Serial-Scale_s_en_501145.pdf" target="_blank" rel="noopener noreferrer" className="self-center text-sm underline">Manufacturer setup manual</a></div>
      {message && <p role="status" className="text-sm">{message}</p>}
      <ScaleReadPanel scale={scale}/>
      <p className="text-xs text-muted-foreground">Saved settings do not prove a device is connected. Test a known load on the actual register before selling. Certification, calibration and local approval must match your use; openTILL software does not certify a scale. Standalone CAS SW20/SW50 remain manual-entry devices. Generic USB HID, Bluetooth and Ethernet scales are not integrated by this driver.</p>
    </CardContent>
  </Card>;
}
