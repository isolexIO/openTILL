import {useEffect, useState} from 'react';
import {stripeMerchantRequest} from '@/lib/stripeMerchantClient';

export default function StripePOSPINSetup({merchantId, request = stripeMerchantRequest, provider = 'stripe', children}) {
  const [data, setData] = useState(null), [selected, setSelected] = useState(''), [pin, setPin] = useState(''), [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  async function refresh() {
    const next = await request('pos/pin/status', {merchant_id: merchantId});
    setData(next);
    setSelected(current => next.employees.some(employee => employee.id === current) ? current : next.self_employee_id || (next.can_enroll_self ? 'self' : next.employees[0]?.id || ''));
  }
  useEffect(() => {
    setData(null); setSelected(''); setPin(''); setConfirmation(''); setError(''); setMessage('');
    if (merchantId) refresh().catch(err => setError(err.message));
  }, [merchantId, request]);
  const employee = data?.employees.find(value => value.id === selected);
  async function save(event) {
    event.preventDefault(); setError(''); setMessage('');
    if (!/^\d{6}$/.test(pin) || pin !== confirmation) {setError('Enter the same six-digit PIN in both fields.'); return;}
    setBusy(true);
    try {
      await request('pos/pin/setup', {merchant_id: merchantId, employee_id: selected, pin, expected_pin_version: employee?.pin_version ?? 0});
      setPin(''); setConfirmation('');
      setMessage('PIN saved. Lock and unlock the POS station with this PIN before taking a payment. Existing cashier authorizations were invalidated.');
      await refresh();
    } catch (err) {setError(err.message);} finally {setBusy(false);}
  }
  return <section className="space-y-3 border-t pt-4" aria-labelledby={provider+'-pin-title'}>
    <h3 id={provider+'-pin-title'} className="font-semibold">POS staff PIN</h3>
    <p className="text-sm text-slate-600">The merchant owner can enroll their own POS profile or set a PIN for an active staff member. A PIN unlocks the selected station; it does not change staff permissions or replace wallet sign-in.</p>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
    {!data ? <p className="text-sm text-slate-600">Loading staff PIN settings…</p> : !selected ? <p className="text-sm text-slate-600">No active staff profile is available. Sign in as the linked merchant owner to enroll your own POS profile, or activate a staff account first.</p> : <form onSubmit={save} className="space-y-3">
      <label className="block text-sm font-medium">Staff member<select value={selected} onChange={event => {setSelected(event.target.value); setPin(''); setConfirmation(''); setMessage('');}} disabled={busy} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
        {data.can_enroll_self && <option value="self">Create my owner POS profile</option>}
        {data.employees.map(value => <option key={value.id} value={value.id}>{value.name} · {value.role} · {value.has_pin ? 'PIN set' : 'No PIN'}</option>)}
      </select></label>
      {employee && !employee.can_authorize_stripe && <p className="text-sm text-amber-800">This staff profile cannot authorize POS payments. A manager or cashier needs Process Orders permission; setting a PIN leaves permissions unchanged. Linked staff accounts must also be activated.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium">New six-digit PIN<input type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="new-password" value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))} required disabled={busy} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2"/></label>
        <label className="block text-sm font-medium">Confirm PIN<input type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value.replace(/\D/g, '').slice(0, 6))} required disabled={busy} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2"/></label>
      </div>
      <button disabled={busy || !selected || pin.length !== 6 || confirmation !== pin} className="rounded-lg bg-slate-900 px-4 py-2 font-medium text-white disabled:opacity-50">{busy ? 'Saving PIN…' : employee?.has_pin ? 'Reset staff PIN' : 'Set staff PIN'}</button>
    </form>}
    {data?.employees.some(person => person.has_pin && person.can_authorize_stripe) && children}
  </section>;
}
