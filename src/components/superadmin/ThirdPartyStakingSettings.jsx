import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RefreshCw, Save } from 'lucide-react';

const API_BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');
const fields = [
  ['provider_name', 'Provider name', 'text', ''],
  ['website_url', 'Provider website', 'url', 'https://'],
  ['documentation_url', 'Integration documentation', 'url', 'https://'],
  ['api_base_url', 'API base URL', 'url', 'https://'],
  ['credential_reference', 'Server credential reference', 'text', 'EXTERNAL_PROVIDER_API_KEY'],
];

export function canConfigureStakingProvider(user) {
  return Boolean(user && ['root_admin', 'super_admin'].includes(user.role) && user.status === 'active'
    && !user.is_impersonating && !user.is_demo && !user.demo_session && !user.demo_session_id);
}

export function providerDraft(config = {}) {
  return Object.fromEntries(fields.map(([key]) => [key, typeof config[key] === 'string' ? config[key] : '']));
}

export async function stakingProviderRequest(body) {
  const token = typeof window === 'undefined' ? null : window.localStorage.getItem('opentill_access_token');
  const response = await fetch(API_BASE + '/api/staking-provider/admin', {
    method: body === undefined ? 'GET' : 'PUT', cache: 'no-store',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success === false) throw Object.assign(new Error(result.error || 'Unable to load the provider draft.'), { status: response.status });
  return result;
}

export default function ThirdPartyStakingSettings() {
  const [config, setConfig] = useState(null);
  const [form, setForm] = useState(() => providerDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);

  function apply(value) { setConfig(value); setForm(providerDraft(value)); setStale(false); }
  async function load() {
    setBusy(true); setError(''); setNotice('');
    try { apply((await stakingProviderRequest()).config); }
    catch (cause) { setError(cause.message); setStale(true); }
    finally { setBusy(false); }
  }
  useEffect(() => { load(); }, []);
  async function save(event) {
    event.preventDefault();
    if (busy || stale || !config) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { config: saved } = await stakingProviderRequest({ ...providerDraft(form), expected_version: config.version });
      apply(saved); setNotice('Provider draft saved. The service remains disabled; no provider connection or wallet transaction was made.');
    } catch (cause) { setError(cause.message); if ([401, 403, 409].includes(cause.status)) setStale(true); }
    finally { setBusy(false); }
  }

  return <Card>
    <CardHeader>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>External provider draft</CardTitle>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">Draft only · Disabled</span>
      </div>
      <CardDescription>Keep an external provider's connection details ready for a future integration. This optional draft does not affect POS activation.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-5">
      <p className="text-sm text-gray-600 dark:text-gray-300">Saving this draft does not connect a service, grant wallet access or move funds. A provider-specific integration and verification are required before the service can become available.</p>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-200">{notice}</p>}
      <form onSubmit={save} className="space-y-4">
        <fieldset disabled={busy || !config || stale} className="grid gap-4 sm:grid-cols-2">
          {fields.map(([key, title, type, placeholder]) => <div key={key} className={key === 'credential_reference' ? 'sm:col-span-2' : ''}>
            <Label htmlFor={'staking-provider-' + key}>{title}</Label>
            <Input id={'staking-provider-' + key} type={type} autoComplete="off" value={form[key]} placeholder={placeholder}
              maxLength={key === 'credential_reference' ? 88 : key === 'provider_name' ? 120 : 500}
              onChange={event => setForm(previous => ({ ...previous, [key]: event.target.value }))}/>
          </div>)}
        </fieldset>
        <p className="text-xs text-gray-600 dark:text-gray-300">Use public HTTPS URLs without access tokens, query parameters or fragments. The credential reference is a server-approved environment variable name, not a key or secret. Credentials are configured privately on the server when an integration is implemented.</p>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy || !config || stale}><Save className="mr-2 h-4 w-4" aria-hidden="true"/>{busy ? 'Working…' : 'Save provider draft'}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={load}><RefreshCw className="mr-2 h-4 w-4" aria-hidden="true"/>Refresh draft</Button>
        </div>
        {stale && <p className="text-sm text-amber-800 dark:text-amber-200">Refresh the draft before making further changes.</p>}
        {config && <p className="text-xs text-gray-500 dark:text-gray-400">Draft version {config.version}{config.updated_at ? ` · Updated ${new Date(config.updated_at).toLocaleString()}` : ''}</p>}
      </form>
    </CardContent>
  </Card>;
}
