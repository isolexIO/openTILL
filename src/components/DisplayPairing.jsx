import { useState } from 'react';
import { openTILL } from '@/api/openTILLClient';

// Merchant generates the code from an authenticated POS session.
// Display operator enters the pairing ID and one-time code on this screen.
export default function DisplayPairing({ merchantId, stationId, deviceType, bootstrap = false }) {
  const [id, setId] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const claim = async (event) => {
    event.preventDefault();
    if (!bootstrap && (!merchantId || !stationId)) return setMessage('Merchant and station are required.');
    setBusy(true); setMessage('');
    try {
      const { data } = await openTILL.functions.invoke('claimDevicePairing', { pairing_id: id.trim(), pairing_code: code.trim() });
      if ((!bootstrap && (data.merchant_id !== merchantId || String(data.station_id) !== String(stationId))) || data.device_type !== deviceType) {
        return setMessage('Pairing was issued for a different display. Ask the merchant to revoke it.');
      }
      window.sessionStorage.setItem('opentill_display_pairing', JSON.stringify(data));
      window.dispatchEvent(new CustomEvent('opentill-display-paired', { detail: { pairing_id: data.pairing_id, device_token: data.device_token, merchant_id: data.merchant_id, station_id: data.station_id, device_type: data.device_type, expires_at: data.expires_at } }));
      setCode(''); setMessage('Paired for this tab.');
      if (bootstrap) window.dispatchEvent(new Event('opentill-display-bootstrap')); 
    } catch (err) { setMessage(err.message || 'Pairing failed'); }
    finally { setBusy(false); }
  };
  return <form onSubmit={claim} className="p-3 rounded bg-slate-800 text-white flex flex-wrap items-center gap-2">
    <span>Pair this display</span>
    <input aria-label="Pairing ID" className="text-black p-2 rounded" placeholder="Pairing ID" value={id} onChange={e => setId(e.target.value)} required />
    <input aria-label="One-time pairing code" className="text-black p-2 rounded" placeholder="One-time code" value={code} onChange={e => setCode(e.target.value)} required />
    <button disabled={busy} className="bg-blue-600 rounded p-2" type="submit">{busy ? 'Pairing…' : 'Pair'}</button>
    {message && <span role="status">{message}</span>}
  </form>;
}
