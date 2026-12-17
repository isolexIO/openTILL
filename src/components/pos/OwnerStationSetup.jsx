import {useEffect, useState} from 'react';
import {Store} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {useAuth} from '@/lib/AuthContext';
import {stripeMerchantCountry} from '../../../shared/stripe-merchant-policy.js';
import StripePOSPINSetup from '../payment/StripePOSPINSetup';

async function stationsFor(merchantId) {
  const rows = await openTILL.entities.Station.filter({merchant_id: merchantId});
  if (!Array.isArray(rows) || rows.some(row => !row?.id || row.merchant_id !== merchantId)) {
    throw new Error('Could not verify stations.');
  }
  return rows;
}

export default function OwnerStationSetup({merchant}) {
  const {user, isAuthenticated} = useAuth();
  const merchantId = merchant?.id;
  const eligible = isAuthenticated && user?.role === 'merchant_owner' && user.status === 'active' &&
    !user.is_impersonating && !user.demo_session && merchantId && user.merchant_id === merchantId &&
    merchant.status === 'active' && !merchant.is_demo && !merchant.demo_session_id;
  const [stations, setStations] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setStations(null);
    setError('');
    if (eligible) stationsFor(merchantId).then(rows => {
      if (current) setStations(rows);
    }).catch(() => { if (current) setError('Could not load POS stations. Check your connection and retry.'); });
    return () => { current = false; };
  }, [merchantId, eligible, reload]);

  if (!eligible) return null;
  async function createFirstStation() {
    if (busy || stations?.length !== 0) return;
    setBusy(true);
    setError('');
    try {
      const existing = await stationsFor(merchantId);
      if (!existing.length) {
        await openTILL.entities.Station.create({
          merchant_id: merchantId, station_id: 'main-' + crypto.randomUUID(),
          name: 'Main Station', layout_type: 'counter', is_active: true, sort_order: 0,
        });
      }
      setStations(existing.length ? existing : await stationsFor(merchantId));
    } catch {
      setStations(null);
      setError('Could not confirm station setup. Reload the station list before trying again.');
    } finally { setBusy(false); }
  }

  const active = stations?.filter(station => station.is_active === true) || [];
  return <section aria-label="POS station setup" className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm">
    <div className="flex items-center gap-3">
      <span className="rounded-xl bg-blue-50 p-3 text-blue-700"><Store aria-hidden="true" className="h-6 w-6"/></span>
      <div><h2 className="text-xl font-bold">Point of Sale</h2>
        <p className="text-sm text-slate-600">Set up a station and a staff PIN before your first sale.</p></div>
    </div>
    {error ? <p role="alert" className="text-red-800">{error} <button type="button" className="underline" onClick={() => setReload(value => value + 1)}>Reload stations</button></p> :
      !stations ? <p role="status">Checking stations…</p> :
      stations.length === 0 ? <button type="button" onClick={createFirstStation} disabled={busy}
        className="min-h-12 rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
        {busy ? 'Creating station…' : 'Create Main Station'}
      </button> : !active.length ? <p role="alert">There are no active stations. Reactivate an existing station before opening the register.</p> :
      <p className="text-sm font-medium text-emerald-800">{active.length === 1 ? 'Station ready' : 'Choose an active station below'}</p>}
    {stripeMerchantCountry(merchant) ?
      <StripePOSPINSetup key={merchantId} merchantId={merchantId} provider="station">
    {active.length > 0 && <div className="flex flex-wrap gap-3 border-t pt-4">
      {active.map(station => <a key={station.id} href={'/POS?' + new URLSearchParams({merchant_id: merchantId, station_id: station.id})}
        className="inline-flex min-h-12 max-w-full items-center rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white [overflow-wrap:anywhere]">
        Open {station.name || 'Point of Sale'}
      </a>)}
    </div>}
      </StripePOSPINSetup> :
      <p className="text-sm">Save your legal business country in <a href="/MerchantSetup" className="font-medium text-blue-800 underline">Business setup</a> before setting a PIN.</p>}
  </section>;
}
