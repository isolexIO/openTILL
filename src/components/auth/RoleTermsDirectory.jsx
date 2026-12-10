import { useEffect, useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { downloadTerms, termsText } from '@/lib/downloadTerms';
const roles = { builder: 'Builders', merchant_owner: 'Merchants', customer: 'Customers', ambassador: 'Ambassadors' };
export default function RoleTermsDirectory() {
  const [role, setRole] = useState('customer'), [terms, setTerms] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    let active = true; setTerms(null); setError('');
    openTILL.terms.get(role).then(data => { if (active) setTerms(data); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [role]);
  async function receipt() {
    try {
      const { acceptance } = await openTILL.terms.receipt();
      if (!acceptance) { setError('No role terms acceptance is recorded for this account. Accounts created before this feature do not have a receipt.'); return; }
      downloadTerms('openTILL-signed-terms.json', JSON.stringify(acceptance, null, 2), 'application/json');
    } catch (e) { setError(e.status === 401 ? 'Sign in to download your wallet-signed acceptance.' : e.message); }
  }
  return <section className="mb-10 space-y-4 rounded border border-slate-300 bg-slate-50 p-5 text-slate-900">
    <h2 className="text-xl font-semibold">Role-specific signup terms</h2>
    <p className="text-sm">New accounts sign the terms for their role with their wallet. Current versions are below; your signed receipt contains the version you accepted.</p>
    <label className="block text-sm">Account role<select className="ml-2 rounded border bg-white p-2" value={role} onChange={e => setRole(e.target.value)}>{Object.entries(roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    {terms && <><h3 className="font-semibold">{terms.title}</h3><p className="break-all text-xs">Version: {terms.version}</p><div tabIndex={0} className="max-h-80 overflow-y-auto whitespace-pre-wrap text-sm">{terms.content}</div><button type="button" className="block text-sm underline" onClick={() => downloadTerms(`openTILL-${role}-terms.txt`, termsText(terms))}>Download this version</button></>}
    <button type="button" className="block text-sm underline" onClick={receipt}>Download my wallet-signed acceptance</button>
    {error && <p role="status" className="text-sm text-red-700">{error}</p>}
  </section>;
}
