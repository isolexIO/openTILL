import {useEffect, useRef, useState} from 'react';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';

const roles = new Set(['root_admin', 'super_admin', 'merchant_owner', 'merchant_admin']);
const adjusted = new Set(['reversal_pending', 'reversal_uncertain', 'reversal_declined', 'reversed']);
const statuses = new Set(['not_requested', 'dispatching', 'reversed', 'uncertain', 'declined', 'needs_attention']);
const money = amount => new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'}).format(amount);

export function canReviewNorthReversal({user, merchantId, attempt, preview = false}) {
  return !!(roles.has(user?.role) && !preview && !user.is_impersonating && !user.demo_session &&
    merchantId && attempt?.id && attempt.merchant_id === merchantId &&
    (['root_admin', 'super_admin'].includes(user.role) || (user.merchant_id || user.merchantId) === merchantId) &&
    !attempt.is_demo && !attempt.demo_session && /^(onlineorder|invoice):[^:]+$/.test(attempt.target_key || '') &&
    ((attempt.state === 'approved' && attempt.local_paid === true) || adjusted.has(attempt.state)));
}

export function northReversalResult(data, attemptId, expectedAmount) {
  if (data?.success !== true || data.provider !== 'north' || data.original_attempt_id !== attemptId ||
      !statuses.has(data.status) || data.currency !== 'USD' || !Number.isFinite(data.amount) || data.amount <= 0 ||
      (expectedAmount !== undefined && data.amount !== expectedAmount)) {
    throw new Error('The reversal response could not be matched to this payment. Refresh its status before taking any further action.');
  }
  return data;
}

const statusText = {
  dispatching: 'Reversal pending. Do not send another request.',
  reversed: 'Payment reversed in full. Order fulfillment and invoice administration are shown separately.',
  uncertain: 'Reversal outcome is uncertain. Check North’s transaction record before taking any further action. No repeat request will be sent.',
  declined: 'North declined the reversal. The original payment has not been reversed. Review it in Payments Hub; this request cannot be resent here.',
  needs_attention: 'The reversal needs reconciliation. Check North’s transaction record and contact your administrator. No repeat request will be sent.',
};

export default function NorthPaymentReversal(props) {
  if (!canReviewNorthReversal(props)) return null;
  return <NorthPaymentReversalAction key={`${props.merchantId}:${props.attempt.id}:${props.user.id}`} {...props}/>;
}

export function NorthPaymentReversalAction({merchantId, attempt, onStatus}) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null), [error, setError] = useState(''), [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const pending = useRef(false), mounted = useRef(false), sent = useRef(false);
  useEffect(() => {mounted.current = true; return () => {mounted.current = false;};}, []);
  const request = {merchant_id: merchantId, attempt_id: attempt.id};
  const readStatus = async () => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const {data} = await openTILL.functions.invoke('getNorthReversalStatus', request);
      const verified = northReversalResult(data, attempt.id);
      if (mounted.current) {setResult(verified); onStatus?.(verified);}
    } catch (e) {
      if (mounted.current) setError(e?.response?.data?.error || e?.message || 'Could not verify reversal eligibility.');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const submit = async () => {
    const cleanReason = reason.trim();
    if (pending.current || sent.current || error || result?.status !== 'not_requested' || cleanReason.length < 5 || cleanReason.length > 500 || /[\r\n]/.test(cleanReason)) return;
    pending.current = true; sent.current = true; setSubmitted(true); setBusy(true); setError('');
    setResult(current => ({...current, status: 'dispatching'}));
    try {
      const {data} = await openTILL.functions.invoke('reverseNorthHostedSale', {...request, reason: cleanReason});
      const verified = northReversalResult(data, attempt.id, result.amount);
      if (verified.status === 'not_requested') throw new Error('The reversal outcome could not be confirmed. Refresh its status.');
      if (mounted.current) {setResult(verified); onStatus?.(verified);}
    } catch (e) {
      if (mounted.current) {
        setResult(current => ({...current, status: 'uncertain'}));
        setError('The reversal outcome could not be confirmed. Refresh its status and check North before taking any further action.');
      }
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const confirmed = result?.status === 'reversed' || attempt.state === 'reversed';
  const canSubmit = result?.status === 'not_requested' && !submitted && !busy && reason.trim().length >= 5 && reason.trim().length <= 500 && !/[\r\n]/.test(reason);
  return <div className="space-y-2 min-w-40">
    {confirmed && <p className="font-semibold text-emerald-800 dark:text-emerald-300">Payment reversed</p>}
    {!confirmed && result?.status && statusText[result.status] && <p role="status" className="text-xs text-amber-900 dark:text-amber-200">{statusText[result.status]}</p>}
    <Button size="sm" variant="outline" disabled={busy} onClick={() => {setOpen(true); void readStatus();}}>{adjusted.has(attempt.state) || submitted ? 'View reversal status' : 'Review payment reversal'}</Button>
    <Dialog open={open} onOpenChange={value => {if (!pending.current) setOpen(value);}}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Reverse full online payment</DialogTitle><DialogDescription>For an existing North online order or invoice payment. This is a full payment reversal, not a partial refund.</DialogDescription></DialogHeader>
        <p className="text-sm break-all">{attempt.target_key.startsWith('invoice:') ? 'Invoice' : 'Online order'}: {attempt.target_key.split(':')[1]}</p>
        {result && <p className="text-lg font-semibold">Full payment amount: {money(result.amount)} USD</p>}
        {busy && <p role="status">{submitted ? 'Waiting for North’s reversal result…' : 'Verifying this payment and reversal eligibility…'}</p>}
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
        {result?.status === 'not_requested' && !submitted && !error && <>
          <p className="text-sm">Confirm that the full payment should be reversed. The server uses the original approved amount and North transaction; neither can be changed here.</p>
          <label className="space-y-2 text-sm font-medium">Reason for reversal<Input aria-label="Reason for reversal" value={reason} minLength={5} maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} placeholder="For example, customer requested cancellation"/></label>
        </>}
        {result?.status === 'not_requested' && submitted && <p role="status" className="text-sm text-amber-900 dark:text-amber-200">No reversal is recorded yet. Check North’s transaction record before taking further action. This screen will not resend the request.</p>}
        {result?.status && statusText[result.status] && <p role="status" className="text-sm">{statusText[result.status]}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Close</Button>
          <Button variant="outline" disabled={busy} onClick={readStatus}>Refresh status</Button>
          {result?.status === 'not_requested' && !submitted && !error && <Button variant="destructive" disabled={!canSubmit} onClick={submit}>Reverse {money(result.amount)}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
