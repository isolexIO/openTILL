import React, { useEffect, useState } from 'react';

const defaults = { display_name: '', show_order_notes: false, sound_alerts: false };
const displayChips = [
  { id: 'kitchen_display', name: 'Kitchen Display' },
  { id: 'customer_display', name: 'Customer Display' }
];

// Preferences only. This form never enables a Chip or changes payment behavior.
export default function ChipsDisplaySettings({ merchantId }) {
  const [chipId, setChipId] = useState('kitchen_display');
  const [form, setForm] = useState(defaults);
  const [saved, setSaved] = useState(defaults);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);

  useEffect(() => {
    if (!merchantId) {
      setError('An authenticated merchant session is required.');
      setForm(defaults); setSaved(defaults);
      return;
    }
    const controller = new AbortController();
    setLoading(true); setError(''); setNotice('');
    setForm(defaults); setSaved(defaults);
    fetch(`/api/merchant/chips/display-config?merchant_id=${encodeURIComponent(merchantId)}&chip_id=${encodeURIComponent(chipId)}`, {
      credentials: 'include', cache: 'no-store', signal: controller.signal
    }).then(async response => {
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Unable to load settings (${response.status})`);
      return result;
    }).then(result => {
      if (controller.signal.aborted) return;
      const prefs = {
        display_name: String(result.preferences?.display_name || ''),
        show_order_notes: result.preferences?.show_order_notes === true,
        sound_alerts: result.preferences?.sound_alerts === true
      };
      setForm(prefs); setSaved(prefs);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [merchantId, chipId, reload]);

  async function save(event) {
    event.preventDefault();
    if (!merchantId || saving || loading || !dirty) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/merchant/chips/display-config', {
        method: 'PUT', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ merchant_id: merchantId, chip_id: chipId, preferences: form })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Unable to save (${response.status})`);
      setSaved({ ...form });
      setNotice('Display preferences saved. The POS runtime does not yet apply these settings.');
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }

  return <section aria-label="Display Chip preferences">
    <h2>Display preferences</h2>
    <p>Preferences are stored separately from Chip activation. They do not change live display behavior.</p>
    <label>Display module{' '}
      <select value={chipId} disabled={saving} onChange={event => setChipId(event.target.value)}>
        {displayChips.map(chip => <option key={chip.id} value={chip.id}>{chip.name}</option>)}
      </select>
    </label>
    {loading && <p role="status">Loading preferences…</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!loading && <form onSubmit={save}>
      <label>Display name{' '}
        <input maxLength={60} value={form.display_name} disabled={saving || !merchantId}
          onChange={event => setForm(current => ({ ...current, display_name: event.target.value }))} />
      </label>
      <label><input type="checkbox" checked={form.show_order_notes} disabled={saving || !merchantId}
        onChange={event => setForm(current => ({ ...current, show_order_notes: event.target.checked }))} /> Show order notes</label>
      <label><input type="checkbox" checked={form.sound_alerts} disabled={saving || !merchantId}
        onChange={event => setForm(current => ({ ...current, sound_alerts: event.target.checked }))} /> Sound alerts</label>
      <div>
        <button type="submit" disabled={!dirty || saving || !merchantId}>{saving ? 'Saving…' : 'Save preferences'}</button>
        <button type="button" disabled={saving || !merchantId} onClick={() => setReload(n => n + 1)}>Reload saved</button>
      </div>
    </form>}
  </section>;
}
