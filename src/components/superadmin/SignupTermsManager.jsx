import { useEffect, useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { Button } from '@/components/ui/button';
const roles = { builder: 'Builders', merchant_owner: 'Merchants', customer: 'Customers', ambassador: 'Ambassadors' };
export default function SignupTermsManager() {
  const [role, setRole] = useState('builder'), [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true; setDraft(null); setMessage('');
    openTILL.terms.get(role).then(data => { if (active) setDraft(data); }).catch(e => { if (active) setMessage(e.message); });
    return () => { active = false; };
  }, [role, revision]);
  async function publish(e) {
    e.preventDefault(); if (busy || !draft) return; setBusy(true); setMessage('');
    try {
      const result = await openTILL.terms.publish(role, { title: draft.title, content: draft.content, base_version: draft.version });
      setDraft(result); setMessage('New terms version published for future signups. Existing signed agreements are preserved.');
    } catch (e) { setMessage(e.message); } finally { setBusy(false); }
  }
  return <div className="space-y-5 rounded-lg border bg-white p-6 text-slate-900">
    <h2 className="text-xl font-bold">Signup Terms and Conditions</h2>
    <p className="text-sm text-slate-600">Edit the terms for each account role. Publishing creates a permanent version. The full terms are included in the signup wallet message, and acceptance is saved with the user's signature. Only Super Admins and Root Admins can publish.</p>
    <label className="block">Account role<select className="mt-1 block w-full rounded border p-2" value={role} disabled={busy} onChange={e => setRole(e.target.value)}>{Object.entries(roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    {draft && <form onSubmit={publish} className="space-y-4">
      <p className="break-all text-xs text-slate-500">Current version: {draft.version}</p>
      <label className="block">Title<input required maxLength={160} className="mt-1 block w-full rounded border p-2" value={draft.title} disabled={busy} onChange={e => setDraft({ ...draft, title: e.target.value })}/></label>
      <label className="block">Full role terms<textarea required maxLength={8000} rows={20} className="mt-1 block w-full rounded border p-3 text-sm" value={draft.content} disabled={busy} onChange={e => setDraft({ ...draft, content: e.target.value })}/></label>
      <p className="text-xs text-slate-500">{draft.content.length.toLocaleString()} / 8,000 characters. Plain text is displayed in the wallet.</p>
      <Button type="submit" disabled={busy}>{busy ? 'Publishing…' : 'Publish new version'}</Button>
    </form>}
    <Button type="button" variant="outline" disabled={busy} onClick={() => setRevision(n => n + 1)}>Reload published terms</Button>
    {message && <p role="status" className="text-sm">{message}</p>}
  </div>;
}
