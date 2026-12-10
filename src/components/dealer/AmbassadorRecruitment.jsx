import { useCallback, useEffect, useState } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/use-toast';
import { Users, Copy, CheckCircle, Award, Store, UserPlus, RefreshCw, Wallet } from 'lucide-react';
import { networkAPI, networkTermsForm, usdcAmount, networkAwardStatus } from '@/lib/ambassadorNetworkClient';

export default function AmbassadorRecruitment() {
  const { toast } = useToast();
  const [info, setInfo] = useState(null);
  const [downline, setDownline] = useState([]);
  const [network, setNetwork] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  const loadData = useCallback(async () => {
    setLoading(true); setError(''); setInfo(null); setNetwork(null);
    try {
      const token = localStorage.getItem('dealerToken');
      const [infoRes, downlineRes, status] = await Promise.all([
        openTILL.functions.invoke('dealerAuth', { action: 'get_recruitment_info', token }),
        openTILL.functions.invoke('dealerAuth', { action: 'get_downline', token }),
        networkAPI.status(),
      ]);
      if (!infoRes.data?.success || !downlineRes.data?.success) throw Error('Recruitment information could not be loaded.');
      setInfo(infoRes.data); setDownline(downlineRes.data.downline || []); setNetwork(status);
    } catch (e) { setError(e.message || 'Recruitment information could not be loaded.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { loadData(); }, [loadData]);
  async function copy(value, label) {
    if (!value || !info?.can_recruit_sub_ambassadors) return;
    try { await navigator.clipboard.writeText(value); setCopied(label); setTimeout(() => setCopied(''), 2000); toast({ title: `${label} copied`, description: 'Share it with a prospective ambassador.' }); }
    catch { toast({ variant: 'destructive', title: 'Copy failed', description: 'Select and copy the link manually.' }); }
  }
  const canRecruit = info?.can_recruit_sub_ambassadors === true;
  const terms = networkTermsForm(network?.terms || info?.network_terms || {});
  const awards = network?.awards || [];
  const total = awards.reduce((sum, a) => /^\d+$/.test(String(a.amount_cents)) ? sum + BigInt(a.amount_cents) : sum, 0n);
  const paid = awards.filter(a => ['paid', 'usdc_paid'].includes(a.payout_status || a.status)).reduce((sum, a) => /^\d+$/.test(String(a.amount_cents)) ? sum + BigInt(a.amount_cents) : sum, 0n);
  const code = canRecruit ? info?.referral_code || '' : '';
  const shareUrl = canRecruit ? info?.share_url || '' : '';
  if (loading) return <div role="status" className="rounded-xl border p-6">Loading your sub-ambassador network…</div>;
  if (error) return <div role="alert" className="space-y-3 rounded-xl border border-red-300 p-5"><p>{error}</p><Button variant="outline" onClick={loadData}>Retry network status</Button></div>;
  return <div className="space-y-6">
    <Card className="overflow-hidden">
      <CardHeader className="bg-gradient-to-r from-emerald-500/10 to-blue-500/10"><div className="flex flex-wrap items-center justify-between gap-3"><CardTitle className="flex items-center gap-2 text-lg"><UserPlus className="h-5 w-5 text-emerald-600" />Your sub-ambassador network</CardTitle><Button size="sm" variant="outline" onClick={loadData}><RefreshCw className="mr-2 h-4 w-4" />Refresh</Button></div></CardHeader>
      <CardContent className="space-y-5 p-5 sm:p-6">
        {canRecruit ? <><p className="text-sm text-slate-600 dark:text-slate-300">Share this link with prospective ambassadors. Their signup records you as their direct referrer. Your agreed commission is an additional openTILL expense; it does not reduce their earnings.</p><label className="block text-sm font-semibold">Your ambassador recruitment link<div className="mt-2 flex flex-col gap-2 sm:flex-row"><Input aria-label="Your ambassador recruitment link" readOnly onFocus={e => e.target.select()} value={shareUrl} className="min-w-0 font-mono text-xs" /><Button disabled={!shareUrl} onClick={() => copy(shareUrl, 'Recruitment link')}>{copied === 'Recruitment link' ? <CheckCircle className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}{copied === 'Recruitment link' ? 'Copied' : 'Copy link'}</Button></div></label><label className="block text-sm font-semibold">Your referral code<div className="mt-2 flex flex-col gap-2 sm:flex-row"><Input aria-label="Your ambassador referral code" readOnly onFocus={e => e.target.select()} value={code} className="min-w-0 font-mono text-xs" /><Button variant="outline" disabled={!code} onClick={() => copy(code, 'Referral code')}>{copied === 'Referral code' ? 'Copied' : 'Copy code'}</Button></div></label></> : <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"><p className="font-semibold">Sub-ambassador recruitment is not enabled for this account.</p><p className="mt-1">Ask Super Admin to enable your recruitment permission. Your existing referrals remain attached, and your merchant referral links still work.</p></div>}
        <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl border p-4"><Users className="mb-2 h-5 w-5 text-blue-600" /><p className="text-xl font-bold">{info?.total_recruits ?? downline.length}</p><p className="text-sm text-slate-600 dark:text-slate-300">Direct sub-ambassadors</p></div><div className="rounded-xl border p-4"><Award className="mb-2 h-5 w-5 text-purple-600" /><p className="text-xl font-bold">{terms.commission_percent}%</p><p className="text-sm text-slate-600 dark:text-slate-300">Agreed network commission</p></div><div className="rounded-xl border p-4"><Wallet className="mb-2 h-5 w-5 text-emerald-600" /><p className="text-xl font-bold">{terms.signup_bonus_usd} USDC</p><p className="text-sm text-slate-600 dark:text-slate-300">Qualified referral bonus</p></div></div>
        <div className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-900"><div className="flex flex-wrap gap-2"><Badge variant={terms.enabled ? 'default' : 'secondary'}>{terms.enabled ? 'Commission terms enabled' : 'Commission terms paused'}</Badge><Badge variant="outline">{terms.autopay_enabled ? 'Eligible for automatic payment' : 'Automatic payment disabled'}</Badge><Badge variant="outline">Agreement v{terms.expected_version}</Badge></div><p>Commission is based on your direct sub-ambassadors' verified and funded original earnings. Your one-time referral bonus qualifies with their first such earning, when your agreement is already effective. Recruiting alone does not earn a bonus.</p><p className="text-xs text-slate-600 dark:text-slate-300">Terms apply prospectively. Payment waits until the underlying sub-ambassador earning has been paid. Commissions do not compound through further recruitment levels. Payments also depend on the platform's funded budget, identity verification and your verified USDC payout wallet.</p></div>
      </CardContent>
    </Card>
    <Card><CardHeader><CardTitle className="text-lg">Your direct sub-ambassadors</CardTitle></CardHeader><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-300"><tr>{['Ambassador', 'Status', 'Merchants', 'Joined your network'].map(h => <th className="px-4 py-3" key={h}>{h}</th>)}</tr></thead><tbody>{downline.map(a => <tr className="border-t" key={a.id}><td className="px-4 py-3 font-medium">{a.name || a.id}</td><td className="px-4 py-3"><Badge variant={a.status === 'active' ? 'default' : 'secondary'}>{a.status}</Badge></td><td className="px-4 py-3"><span className="inline-flex items-center gap-1"><Store className="h-3 w-3" />{a.total_merchants ?? 0}</span></td><td className="px-4 py-3 whitespace-nowrap">{a.recruited_at ? new Date(a.recruited_at).toLocaleDateString() : '—'}</td></tr>)}</tbody></table>{!downline.length && <p className="p-6 text-sm text-slate-600 dark:text-slate-300">No direct sub-ambassadors have joined your network yet.</p>}</div></CardContent></Card>
    <Card><CardHeader><CardTitle className="text-lg">Qualified network earnings</CardTitle><p className="text-sm text-slate-600 dark:text-slate-300">Shown below: {usdcAmount(total)} earned · {usdcAmount(paid)} finalized payments</p></CardHeader><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-300"><tr>{['Sub-ambassador', 'Earning', 'USDC', 'Payment status'].map(h => <th className="px-4 py-3" key={h}>{h}</th>)}</tr></thead><tbody>{awards.map(a => <tr className="border-t" key={a.id}><td className="px-4 py-3">{downline.find(d => d.id === a.child_id)?.name || a.child_name || a.child_id}</td><td className="px-4 py-3">{a.kind === 'sub_ambassador_bonus' ? 'Qualified referral bonus' : 'Network commission'}<p className="text-xs text-slate-500">Agreement v{a.terms_version}</p></td><td className="px-4 py-3 whitespace-nowrap">{usdcAmount(a.amount_cents)}</td><td className="px-4 py-3">{networkAwardStatus(a)}{a.transfer_id && <a className="block text-blue-700 underline dark:text-blue-300" target="_blank" rel="noopener noreferrer" href={'https://explorer.solana.com/tx/' + encodeURIComponent(a.transfer_id)}>View transfer</a>}</td></tr>)}</tbody></table>{!awards.length && <p className="p-6 text-sm text-slate-600 dark:text-slate-300">No qualified network earnings yet. Approved original earnings are checked automatically for your agreed commission.</p>}</div><p className="border-t p-4 text-sm">Manage identity verification and your USDC receiving wallet in the Payouts section of your dashboard.</p></CardContent></Card>
  </div>;
}

