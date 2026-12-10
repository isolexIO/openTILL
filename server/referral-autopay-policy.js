import {fail} from './workflow-store.js';

export const REFERRAL_PAYOUT_KINDS = new Set(['sub_ambassador_commission','sub_ambassador_bonus']);
export const ELIGIBLE_SOURCE_STATUSES = new Set(['usdc_paid','transferred']);
export function dollarsToCents(value,{allowZero=false}={}) {
  if(!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(String(value)))throw fail(400,'Use a USD amount with at most two decimal places');
  const [whole,fraction='']=String(value).split('.');
  const cents=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
  if(cents>100000000n||(!allowZero&&cents===0n))throw fail(400,'Amount must be positive and no more than 1,000,000 USDC');
  return Number(cents);
}
export function centsToDollars(value) {
  const cents=BigInt(value||0);return `${cents/100n}.${String(cents%100n).padStart(2,'0')}`;
}
export function feeLamports(value) {
  if(!/^(0|[1-9]\d*)(\.\d{1,9})?$/.test(String(value)))throw fail(400,'Use a SOL amount with at most nine decimal places');
  const [whole,fraction='']=String(value).split('.');const amount=BigInt(whole)*1000000000n+BigInt(fraction.padEnd(9,'0'));
  if(amount>1000000000n)throw fail(400,'Allocate no more than 1 SOL at a time for referral payout fees');
  return Number(amount);
}
export function validateAutopaySettings(body) {
  if(typeof body?.enabled!=='boolean'||!Number.isInteger(body.batch_limit)||body.batch_limit<1||body.batch_limit>25)throw fail(400,'Choose enabled/disabled and a batch limit from 1 to 25');
  return {enabled:body.enabled,dailyCap:dollarsToCents(body.daily_cap_usdc,{allowZero:!body.enabled}),batchLimit:body.batch_limit};
}
export function referralPayoutEligible({award,payout,source,terms,wallet,identity,parentActive,childActive,attempt=null}) {
  return Boolean(award&&payout&&source&&terms&&wallet&&identity&&parentActive&&childActive
    &&(attempt
      ?award.status==='submitted'&&payout.status==='usdc_submitted'&&payout.transfer_id===attempt.signature&&payout.destination===wallet&&wallet===attempt.wallet
      :award.status==='queued'&&payout.status==='reviewed'&&!payout.transfer_id&&!payout.destination)
    &&REFERRAL_PAYOUT_KINDS.has(award.kind)&&payout.kind===award.kind&&payout.currency==='usd'
    &&String(payout.ambassador_id)===String(award.parent_id)&&String(payout.id)===String(award.payout_id)
    &&String(source.id)===String(award.source_payout_id)&&String(source.ambassador_id)===String(award.child_id)
    &&String(source.amount_cents)===String(award.source_amount_cents)
    &&!REFERRAL_PAYOUT_KINDS.has(source.kind)&&ELIGIBLE_SOURCE_STATUSES.has(source.status)
    &&BigInt(payout.amount_cents)>0n&&String(payout.amount_cents)===String(award.amount_cents)
    &&terms.enabled&&terms.autopay_enabled);
}
export function reserveReferralBudget(config,amountCents,spentTodayCents) {
  const amount=BigInt(amountCents),remaining=BigInt(config.authorized_remaining_cents||0),daily=BigInt(config.daily_cap_cents||0),spent=BigInt(spentTodayCents||0);
  if(!config.enabled||amount<=0n||amount>remaining||amount+spent>daily)throw fail(409,'Referral autopay is paused or its authorized/daily budget is exhausted');
  return String(remaining-amount);
}
export function transferResult(status,blockHeight,lastHeight) {
  if(status?.err)return 'needs_review';
  if(status?.confirmationStatus==='finalized')return 'paid';
  if(!status&&Number(blockHeight)>Number(lastHeight))return 'needs_review';
  return 'submitted';
}
