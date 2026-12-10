import {Buffer} from 'buffer';
import bs58 from 'bs58';
import {Transaction} from '@solana/web3.js';
import {AD_PLACEMENTS,adPlacementTerms} from '../../shared/ad-commerce-policy.js';

const quoteFields = ['id','campaign_id','buyer','vault','mint','token_program','decimals','with_transfer_fee','gross_raw','net_raw','transfer_fee_raw','amount_duc','usd_amount','created_at','expires_at','transaction','message','blockhash','lastValidBlockHeight','network_fee_lamports','ata_rent_lamports','max_sol_cost_lamports','status','signature'];
export const campaignStateLabel = status => ({draft:'Draft',prepared:'Payment quote ready',submitted:'Payment confirming',pending_review:'Paid · awaiting admin approval',changes_requested:'Changes requested',approved:'Approved',paused:'Paused'}[status] || 'Checking status');
export const canEditAdCampaign = campaign => ['draft','changes_requested'].includes(campaign?.status);
export const hasAdPlacementPrice = placement => placement?.usd_price!==null && placement?.usd_price!==undefined && placement.usd_price!=='' && Number.isFinite(Number(placement.usd_price)) && Number(placement.usd_price)>0;
function validPlacementTerms(quote) {
  const terms=adPlacementTerms(quote);
  if(terms.length<1||terms.length>AD_PLACEMENTS.length||new Set(terms.map(item=>item.placement)).size!==terms.length)return false;
  let totalCents=0;
  for(const item of terms){
    if(!AD_PLACEMENTS.some(placement=>placement.id===item.placement)||!/^[a-f0-9-]{36}$/i.test(item.media_id||'')||!/^[a-f0-9]{64}$/i.test(item.media_sha256||'')||!Number.isInteger(item.duration_days)||item.duration_days<1||item.duration_days>365||!/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(String(item.usd_amount??'')))return false;
    const [dollars,fraction='']=String(item.usd_amount).split('.');
    const amount=Number(dollars)*100+Number(fraction.padEnd(2,'0'));
    if(amount<=0)return false;
    totalCents+=amount;
  }
  return totalCents<=99999999&&quote.placement===(terms.length===1?terms[0].placement:'multiple')&&quote.duration_days===Math.max(...terms.map(item=>item.duration_days))&&(totalCents/100).toFixed(2)===String(quote.usd_amount);
}
export function assertAdCampaignTerms(quote,campaign) {
  const hasPlacementTerms=Array.isArray(quote?.placements)||Array.isArray(campaign?.placements);
  const placementTermsMatch=!hasPlacementTerms||(Array.isArray(quote?.placements)&&Array.isArray(campaign?.placements)&&validPlacementTerms(quote)&&JSON.stringify(adPlacementTerms(quote))===JSON.stringify(adPlacementTerms(campaign)));
  if(!quote||!campaign||quote.campaign_id!==campaign.id||quote.id!==campaign.active_quote_id||campaign.status!=='prepared'||campaign.payment_status!=='unpaid'
    ||quote.placement!==campaign.placement||quote.duration_days!==campaign.duration_days||quote.revision!==campaign.revision
    ||String(quote.usd_amount)!==String(campaign.usd_amount)||quote.amount_duc!==campaign.amount_duc||!placementTermsMatch) {
    throw new Error('The payment quote does not match this campaign and its purchased placements. Refresh before paying.');
  }
}
export const adPendingKey = ownerKey => typeof ownerKey === 'string' && ownerKey.length > 1 ? `opentill:ad-payment:${encodeURIComponent(ownerKey)}` : null;
export const encodeAdTransaction = transaction => Buffer.from(transaction.serialize()).toString('base64');

export function checkedAdPending(value, ownerKey) {
  try {
    if (!ownerKey || value?.ownerKey !== ownerKey || value.version !== 1 || !value.quote || value.quoteId !== value.quote.id || value.campaignId !== value.quote.campaign_id || value.buyer !== value.quote.buyer || typeof value.transaction !== 'string' || value.transaction.length > 20000) return null;
    const signed = Transaction.from(Buffer.from(value.transaction, 'base64'));
    const original = Transaction.from(Buffer.from(value.quote.transaction, 'base64'));
    if (signed.feePayer?.toBase58() !== value.buyer || !signed.verifySignatures(true) || !Buffer.from(signed.serializeMessage()).equals(Buffer.from(original.serializeMessage())) || !signed.signature || bs58.encode(signed.signature) !== value.signature) return null;
    return {...value, quote:Object.fromEntries(quoteFields.filter(key => Object.hasOwn(value.quote,key)).map(key => [key,value.quote[key]]))};
  } catch { return null; }
}

export function createAdPending(quote, signed, ownerKey) {
  const value = {version:1,ownerKey,campaignId:quote.campaign_id,quoteId:quote.id,buyer:quote.buyer,signature:bs58.encode(signed.signature),transaction:encodeAdTransaction(signed),quote};
  const checked = checkedAdPending(value, ownerKey);
  if (!checked) throw new Error('The approved transaction could not be tracked. Nothing was submitted.');
  return checked;
}
export function saveAdPending(storage, value) {
  const checked = checkedAdPending(value, value?.ownerKey), key = adPendingKey(value?.ownerKey);
  if (!checked || !key) throw new Error('The approved transaction could not be tracked. Nothing was submitted.');
  storage.setItem(key, JSON.stringify(checked));
}
export function readAdPending(storage, ownerKey) {
  const key = adPendingKey(ownerKey);
  if (!key) return null;
  const raw = storage.getItem(key);
  if (!raw) return null;
  let checked;
  try { checked = checkedAdPending(JSON.parse(raw), ownerKey); } catch { /* Keep the lock until the payment can be checked. */ }
  if (!checked) throw new Error('Saved ad-payment details could not be verified. Ask support to check the payment before paying again.');
  return checked;
}
