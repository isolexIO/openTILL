import { useEffect, useRef, useState } from 'react';
import { Transaction } from '@solana/web3.js';
import { useWallet } from '@solana/wallet-adapter-react';
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui';
import { BadgeCheck, Landmark, PauseCircle, PlayCircle } from 'lucide-react';
import SolanaWalletProvider from '@/components/auth/SolanaWalletProvider';
import { Button } from '@/components/ui/button';
import { action, ErrorNotice, field, muted, number, panel, primary, RewardTotals } from './FlockView';

const validDuc = value => /^(0|[1-9]\d{0,6})(\.\d{1,4})?$/.test(value) && Number(value) > 0 && Number(value) <= 1000000;
const validSol = value => /^[01](\.\d{1,9})?$/.test(value) && Number(value) > 0 && Number(value) <= 1;
const ready = node => node?.status === 'active' && node.wallet_ready && node.payout_wallet && !node.payout_hold && Number(node.available_duc) >= 0.0001;
const encode = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
const statusText = {
  prepared: 'Awaiting a vault signature. Prepare again if the transaction expired or the page was reloaded.',
  funding: 'Waiting for confirmation on Solana. Refresh to check the transaction before taking any further action.',
  funded: 'Funding confirmed. Operator rewards still require individual approval.',
  failed: 'Funding failed. Review the vault transaction and balances before preparing another budget.',
  review: 'Funding needs manual reconciliation. Check the transaction before taking further action.'
};

function BudgetDetails({ budget }) {
  return <div className="space-y-3">
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        ['Budget', budget.amount + ' DUC'], ['Remaining', budget.remaining_duc + ' DUC'],
        ['Daily cap (UTC)', budget.daily_duc + ' DUC'], ['Fee allocation', budget.fee_sol + ' SOL']
      ].map(([key, value]) => <div key={key} className="min-w-0">
        <dt className={muted}>{key}</dt>
        <dd className="font-semibold tabular-nums [overflow-wrap:anywhere]" translate="no">{value}</dd>
      </div>)}
    </dl>
    <div className="grid gap-3 sm:grid-cols-2">
      {[['DUC vault', budget.vault], ['Flock budget wallet', budget.payer]].map(([label, address]) =>
        <div key={label} className={muted}>{label}<p className="break-all font-mono text-xs" translate="no">{address || 'Unavailable'}</p></div>)}
    </div>
    <p className={muted}>{statusText[budget.status] || 'Refresh before continuing.'}</p>
    {budget.signature && <a className="inline-block text-sm font-semibold text-blue-700 underline dark:text-blue-300" target="_blank" rel="noreferrer"
      href={'https://explorer.solana.com/tx/' + encodeURIComponent(budget.signature)}>View funding transaction</a>}
  </div>;
}

function BudgetFunding({ state }) {
  const { publicKey, signTransaction, connected } = useWallet();
  const signer = publicKey?.toBase58();
  const { budget } = state.snapshot;
  const [prepared, setPrepared] = useState(null);
  const [error, setError] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [signing, setSigning] = useState(false);
  const signingAttempt = useRef(null);
  const matches = !!prepared && connected && prepared.signer === signer && prepared.vault === signer &&
    prepared.id === budget?.id && budget?.status === 'prepared' && budget.vault === signer && !!budget.payer &&
    ['amount', 'fee_sol', 'daily_duc'].every(key => Number(prepared[key]) === Number(budget[key]));
  const busy = signing || state.busy;
  useEffect(() => () => { signingAttempt.current = null; }, [matches, signer, budget?.id]);

  async function prepare(event) {
    event.preventDefault();
    if (busy || !connected || !signer || !signTransaction) return;
    const { amount, fee_sol, daily_duc } = Object.fromEntries(new FormData(event.currentTarget));
    if (!validDuc(amount) || !validDuc(daily_duc) || Number(daily_duc) > Number(amount)) {
      setError('Enter a positive DUC budget and daily cap, each up to 1,000,000 with four decimal places. The cap cannot exceed the budget.');
      return;
    }
    if (!validSol(fee_sol)) {
      setError('Enter a positive allocation up to 1 SOL with up to nine decimal places.');
      return;
    }
    setError('');
    setAccepted(false);
    const request = { action: 'prepare_budget', signer, amount, fee_sol, daily_duc };
    const result = await state.run(request, 'Budget prepared. Review the details before signing.');
    if (result?.id && result.transaction && result.policy && result.vault === signer) {
      setPrepared({ ...result, signer, amount, fee_sol, daily_duc });
    } else if (result) setError('The prepared budget could not be matched to the connected vault. Prepare again.');
  }

  async function sign() {
    if (!matches || !accepted || !signTransaction || busy || signingAttempt.current) return;
    const attempt = {};
    signingAttempt.current = attempt;
    setSigning(true);
    setError('');
    let submitting = false;
    try {
      const transaction = Transaction.from(Uint8Array.from(atob(prepared.transaction), char => char.charCodeAt(0)));
      const memo = transaction.instructions.at(-1);
      if (transaction.feePayer?.toBase58() !== signer || !prepared.policy.includes(budget.payer) ||
          memo?.programId.toBase58() !== 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr' ||
          new TextDecoder().decode(memo.data) !== prepared.policy) throw Error();
      const before = encode(transaction.serializeMessage());
      const signed = await signTransaction(transaction);
      if (attempt !== signingAttempt.current || encode(signed.serializeMessage()) !== before || !signed.verifySignatures()) throw Error();
      submitting = true;
      const result = await state.run({ action: 'fund_budget', id: prepared.id, signed: encode(signed.serialize()) },
        'Funding submitted. Wait for confirmation before enabling automatic payments.');
      if (!result) throw Error();
    } catch {
      setError(submitting
        ? 'Funding could not be confirmed. Check the vault and refresh the budget status before retrying.'
        : 'The vault signature was cancelled or the transaction changed. Prepare a fresh budget to try again.');
    } finally {
      signingAttempt.current = null;
      setSigning(false);
      setPrepared(null);
      setAccepted(false);
    }
  }

  return <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-700">
    <p className={muted}>Connect the configured DUC vault. Signing moves DUC and the SOL fee allocation to the dedicated Flock budget wallet. Transfer fees can reduce spendable DUC. The vault also pays Solana network and token account setup costs.</p>
    <div className="[&_.wallet-adapter-button]:max-w-full"><WalletMultiButton /></div>
    {error && <ErrorNotice>{error}</ErrorNotice>}
    {state.error && <ErrorNotice>{state.error}</ErrorNotice>}
    {prepared ? <div className="space-y-3">
      {!matches && <ErrorNotice>The connected vault or prepared terms changed. Discard and prepare a fresh budget.</ErrorNotice>}
      <div className={muted}>
        <h4 className="font-semibold">Vault debit and funding terms</h4>
        <p className="mt-2 whitespace-pre-wrap break-all font-mono text-xs" translate="no">{prepared.policy}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" disabled={busy || !matches} checked={accepted} onChange={event => setAccepted(event.target.checked)} />
        <span>I reviewed the vault and destination above. I authorize funding {prepared.amount} DUC and {prepared.fee_sol} SOL with a daily cap of {prepared.daily_duc} DUC. Automatic payments require separate activation.</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" className={action} variant="outline" disabled={busy} onClick={() => setPrepared(null)}>Discard</Button>
        <Button type="button" className={primary} disabled={busy || !accepted || !matches || !signTransaction} onClick={sign}>
          {signing ? 'Awaiting vault approval…' : 'Review and sign in wallet'}
        </Button>
      </div>
    </div> : <form className="space-y-3" onSubmit={prepare}>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ['amount', 'Total DUC budget'], ['daily_duc', 'Daily DUC cap (UTC)'], ['fee_sol', 'SOL for fees']
        ].map(([name, label]) => <label key={name} className="min-w-0 text-sm font-semibold">{label}
          <input required type="text" name={name} inputMode="decimal" autoComplete="off" maxLength={12} className={field + ' mt-1'}
            defaultValue={name === 'fee_sol' ? '0.05' : ''} />
        </label>)}
      </div>
      <Button type="submit" className={primary} disabled={busy || !connected || !signer || !signTransaction}>Prepare budget</Button>
    </form>}
  </div>;
}

function RewardApproval({ state, onReview, node }) {
  const { budget } = state.snapshot;
  const [amount, setAmount] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const ceiling = Math.min(Number(node.available_duc), Number(budget?.daily_duc), Number(budget?.remaining_duc));
  const eligible = budget?.status === 'funded' && ready(node) && ceiling > 0;
  const valid = validDuc(amount) && Number(amount) <= ceiling;
  function review(event) {
    event.preventDefault();
    if (!eligible || !reviewed || !valid) return;
    onReview({
      title: 'Approve this operator reward?', button: 'Approve reward',
      subject: <>{amount} DUC · {node.hostname}<span className="mt-2 block break-all font-mono text-xs">{node.payout_wallet}</span></>,
      detail: 'Confirm the net amount and verified destination. An approved reward may transfer automatically once payments are enabled and budget limits permit.',
      message: 'Reward approved. Check pending and paid totals for the transfer status.',
      payload: { action: 'approve_reward', node_id: node.id, amount, previous_approved: String(node.approved_duc), payout_wallet: node.payout_wallet },
      isCurrent: snapshot => {
        const latest = snapshot.nodes.find(item => item.id === node.id);
        return snapshot.budget?.id === budget.id && snapshot.budget.status === 'funded' && ready(latest) &&
          Number(snapshot.budget.remaining_duc) >= Number(amount) && snapshot.budget.enabled === budget.enabled &&
          latest.approved_duc === node.approved_duc && latest.payout_wallet === node.payout_wallet && latest.available_duc === node.available_duc;
      }
    });
  }
  return <div className="space-y-3">
    <p className="text-sm font-semibold [overflow-wrap:anywhere]" translate="no">{node.operator_email}</p>
    <RewardTotals node={node} />
    {eligible ? <form onSubmit={review} className="space-y-3">
      <label className="block max-w-sm text-sm font-semibold">Net DUC to approve
        <input type="text" required value={amount} onChange={event => { setAmount(event.target.value); setReviewed(false); }}
          inputMode="decimal" autoComplete="off" maxLength={12} className={field + ' mt-1'} />
      </label>
      <p className={muted}>Up to {number(ceiling)} DUC before pending commitments and fees. Leave room for transfer fees within the daily cap and budget.</p>
      {amount && !valid && <p className="text-sm text-red-700 dark:text-red-300">Use up to four decimal places and stay within the available amount.</p>}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" disabled={!valid} checked={reviewed} onChange={event => setReviewed(event.target.checked)} />
        I checked the processing records, refunds, disputes and payment destination.
      </label>
      <Button type="submit" className={primary} disabled={!valid || !reviewed || state.busy}>Review approval</Button>
    </form> : <p className={muted}>{budget?.status !== 'funded' || Number(budget.remaining_duc) <= 0
      ? 'Fund a budget before approving rewards.' : node.status !== 'active' ? 'Only active nodes qualify for approval.'
      : !node.payout_hold && node.wallet_ready ? 'No additional DUC is available for approval.' : ''}</p>}
  </div>;
}

export default function FlockBudget({ state, onReview }) {
  const { budget, nodes } = state.snapshot;
  const [selection, setSelection] = useState(null);
  const [showFunding, setShowFunding] = useState(false);
  const node = nodes.find(item => item.id === selection) || nodes[0];
  if (budget === undefined) return <ErrorNotice>Payment budget status is unavailable. Refresh before continuing.</ErrorNotice>;
  const canPrepare = !budget || ['prepared', 'failed'].includes(budget.status) ||
    (budget.status === 'funded' && Number(budget.remaining_duc) === 0 && nodes.every(item => item.pending_duc === 0));
  const enabled = budget?.status === 'funded' && budget.enabled;
  function reviewAutopay() {
    const next = !enabled;
    onReview({
      title: next ? 'Enable automatic payments?' : 'Pause automatic payments?',
      detail: next ? 'Approved DUC rewards may be sent immediately to verified wallets. Each new reward still needs manual approval.'
        : 'This stops new automatic payments. Previously submitted transfers may still complete.',
      subject: budget.remaining_duc + ' DUC remaining · ' + budget.daily_duc + ' DUC per UTC day',
      button: next ? 'Enable payments' : 'Pause payments',
      payload: { action: 'autopay', id: budget.id, enabled: next },
      message: next ? 'Automatic payments enabled.' : 'Automatic payments paused.',
      isCurrent: snapshot => snapshot.budget?.id === budget.id && snapshot.budget.status === 'funded' &&
        snapshot.budget.enabled === enabled && snapshot.budget.remaining_duc === budget.remaining_duc
    });
  }
  return <>
    <section className={panel + ' space-y-4 p-5 sm:p-6'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-lg font-bold"><Landmark className="h-5 w-5" /> DUC payment budget</h3>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-medium dark:bg-slate-700">
          Automatic payments {enabled ? 'on' : 'off'}
        </span>
      </div>
      {budget ? <BudgetDetails budget={budget} /> : <p className={muted}>No budget has been funded. Funding, reward approval and automatic payments are separate steps.</p>}
      <div className="flex flex-wrap gap-2">
        {canPrepare && !showFunding && <Button type="button" className={action} variant="outline" disabled={state.busy} onClick={() => setShowFunding(true)}>Set up funding</Button>}
        {budget?.status === 'funded' && <Button type="button" className={primary} disabled={state.busy || (!enabled && Number(budget.remaining_duc) <= 0)} onClick={reviewAutopay}>
          {enabled ? <PauseCircle /> : <PlayCircle />} {enabled ? 'Pause automatic payments' : 'Enable automatic payments'}
        </Button>}
      </div>
      {canPrepare && showFunding && <SolanaWalletProvider autoConnect={false} localStorageKey="opentill-flock-vault">
        <BudgetFunding state={state} />
      </SolanaWalletProvider>}
    </section>
    <section className={panel + ' space-y-4 p-5 sm:p-6'}>
      <h3 className="flex items-center gap-2 text-lg font-bold"><BadgeCheck className="h-5 w-5" /> Review operator rewards</h3>
      <p className={muted}>Review each node’s verified processing monthly. Deduct refunds and disputed activity before approving a new net amount. Approved amounts do not renew automatically.</p>
      {node ? <>
        <label className="block max-w-sm text-sm font-semibold">Node for review
          <select value={node.id} onChange={event => setSelection(Number(event.target.value))} className={field + ' mt-1'}>
            {nodes.map(item => <option key={item.id} value={item.id}>{item.hostname} · {number(item.available_duc)} DUC</option>)}
          </select>
        </label>
        <RewardApproval key={[node.id, node.status, node.approved_duc, node.available_duc, node.payout_wallet, node.payout_hold, budget?.id, budget?.enabled].join(':')}
          state={state} onReview={onReview} node={node} />
      </> : <p className={muted}>Node totals will appear after an operator is added.</p>}
    </section>
  </>;
}
