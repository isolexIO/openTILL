import { downloadTerms, termsText } from '@/lib/downloadTerms';

export default function RoleTermsConsent({ state, disabled = false }) {
  if (state.loading) return <p role="status">Loading the terms for your role…</p>;
  if (state.required === false) return null;
  return <section className="space-y-3 rounded-lg border border-slate-500 bg-white p-4 text-slate-900">
    {state.error ? <p role="alert" className="text-red-700">{state.error}</p> : state.terms && <>
      <h2 className="font-semibold">{state.terms.title}</h2>
      <p className="break-all text-xs text-slate-500">Version: {state.terms.version}</p>
      <div tabIndex={0} role="region" aria-label="Full terms for your account role" className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded border border-slate-200 p-3 text-sm">{state.terms.content}</div>
      <p className="text-xs"><a href="/TermsOfService" target="_blank" rel="noreferrer" className="underline">General Terms of Service</a> · <a href="/PrivacyPolicy" target="_blank" rel="noreferrer" className="underline">Privacy Policy</a></p>
      <button type="button" className="text-sm underline" onClick={() => downloadTerms(`openTILL-${state.terms.role}-terms.txt`, termsText(state.terms))}>Download these terms</button>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={Boolean(state.accepted)} disabled={disabled} onChange={e => state.setAccepted(e.target.checked)}/><span>I have read and agree to these role-specific terms. My wallet signature will record acceptance of this exact version.</span></label>
    </>}
    <button type="button" disabled={disabled || state.loading} className="text-xs underline" onClick={state.reload}>Reload current terms</button>
  </section>;
}
