import {useState} from 'react';

const validCap = value => Number.isInteger(value) && value >= 1 && value <= 300;
const percent = bps => (bps / 100).toFixed(2);
const muted = 'text-sm leading-6 text-slate-600 dark:text-slate-300';

// Read decimal digits directly so a sub-basis-point input never rounds up.
function parseCap(input) {
  const parts = /^([0-3]?)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!parts) return null;
  const bps = Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0'));
  return validCap(bps) ? bps : null;
}

export default function StripeSurchargeSetup({status, disabled, action}) {
  const policy = status.surcharge;
  const saved = validCap(policy?.cap_bps) ? policy.cap_bps : 300;
  const [input, setInput] = useState(percent(saved));
  const cap = parseCap(input);
  const optedIn = policy?.opted_in === true || policy?.enabled === true;
  const versioned = Number.isSafeInteger(policy?.version) && policy.version >= 0;
  const available = versioned && status.ready === true && policy.reviewed === true && policy.available === true;
  const canManage = status.can_manage === true && versioned && !disabled;
  const active = available && policy?.enabled === true;
  const canSave = canManage && available && cap !== null && (!active || cap !== saved);

  function save(turnOn) {
    // An incomplete edit or a lapsed review must never prevent opting out.
    if (turnOn ? !canSave : !canManage || !optedIn) return;
    return action('surcharge', {enabled: turnOn, cap_bps: turnOn ? cap : saved, version: policy.version});
  }

  return <section className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700" aria-label="openTILL PAY surcharge">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">In-person credit card surcharge</h3>
      <span role="status" className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold dark:bg-slate-800">
        {active ? 'On · up to ' + percent(saved) + '%' : optedIn ? 'Paused' : 'Off'}
      </span>
    </div>
    <p className={muted}>Only eligible credit cards on approved readers at reviewed U.S. locations qualify. Post the required notices. Show customers the fee and total before they approve payment or choose another method.</p>
    <p className={muted}>The fee cannot exceed your limit, the verified processing cost for this sale or any lower provider, network or local limit. The calculation excludes fees on the surcharge itself. The platform rate alone does not establish your cost.</p>
    <p className={muted}>Debit and prepaid cards, online orders and invoices carry no surcharge. If card eligibility or processing cost cannot be verified, the surcharge is $0.</p>
    <p className={muted}>You must refund the full surcharge on a full refund and its proportional share on a partial refund.</p>
    {!available && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
      {!versioned ? 'Refresh account & readers to check surcharge availability.'
        : !status.ready ? 'Complete card payment setup before enabling surcharges.'
        : !policy.reviewed ? 'Your reader location and processing costs need review before you can enable surcharges.'
        : 'Surcharges are unavailable for this account or reader location.'}
    </p>}
    {status.can_manage === true ? <>
      <label className="block text-sm font-medium">
        Maximum surcharge (% of subtotal after discounts)
        <input type="text" inputMode="decimal" autoComplete="off" value={input}
          className="mt-1 block w-32 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"
          disabled={!available || !canManage} onChange={event => setInput(event.target.value)}
          aria-invalid={cap === null} aria-describedby="pay-surcharge-limit" />
      </label>
      <p id="pay-surcharge-limit" className={cap === null ? 'text-sm text-red-700 dark:text-red-300' : muted}>
        Enter 0.01% to 3.00% with up to two decimal places. Tax and tips are excluded.
      </p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="rounded-lg bg-violet-700 px-4 py-2.5 font-semibold text-white hover:bg-violet-800 disabled:opacity-50"
          disabled={!canSave} onClick={() => save(true)}>{active ? 'Save surcharge limit' : 'Enable surcharge'}</button>
        {optedIn && <button type="button" className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold disabled:opacity-50 dark:border-slate-600"
          disabled={!canManage} onClick={() => save(false)}>Turn off surcharge</button>}
      </div>
    </> : <p className={muted}>Only the merchant owner can change this preference.</p>}
  </section>;
}
