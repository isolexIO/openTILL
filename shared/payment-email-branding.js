import {escapeEmailHtml} from './invitation-branding.js';
import {normalizeCurrency} from './currency.js';

// Reuse the public asset displayed by OpenTILLPaymentsLogo. Email images need
// absolute URLs; never append invoice tokens or customer information here.
export const PAYMENTS_EMAIL_LOGO_URL='https://main.opentill.io/opentill-payments-logo.png';
export const PAYMENTS_SUPPORT_EMAIL='jason@opentill.io';
export const PAYMENTS_SITE_URL='https://main.opentill.io';

const escape=escapeEmailHtml;
const providerLabels={north:'openTILL Payments',stripe:'Stripe',solana_pay:'Solana Pay',paypal:'PayPal',moonpay_commerce:'card checkout — merchant receives USDC on Solana'};

function secureInvoiceUrl(value){
  const url=new URL(value);
  if(url.origin!==PAYMENTS_SITE_URL||url.pathname!=='/PayInvoice'||url.username||url.password||url.hash)throw new TypeError('An openTILL invoice payment link is required');
  return url.href;
}

function renderEmail({title,paragraphs,action,provider}){
  const providerNote=provider==='north'?'Card processing is provided by North.':'';
  const support='For invoice questions, contact the merchant. For openTILL Payments support: '+PAYMENTS_SUPPORT_EMAIL;
  const text=['openTILL Payments',title,...paragraphs,action?`${action.label}: ${action.url}`:'',providerNote,support,PAYMENTS_SITE_URL].filter(Boolean).join('\n\n');
  const html=`<!doctype html><html lang="en"><body style="margin:0;background:#f4f7fb;color:#17263c;font-family:Arial,Helvetica,sans-serif;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #dce5ef;border-radius:12px;"><tr><td style="padding:28px 24px;border-bottom:1px solid #dce5ef;"><a href="${PAYMENTS_SITE_URL}"><img src="${PAYMENTS_EMAIL_LOGO_URL}" width="300" alt="openTILL Payments" border="0" style="display:block;width:300px;max-width:100%;height:auto;" /></a></td></tr><tr><td style="padding:24px;"><h1 style="font-size:24px;line-height:1.3;margin:0 0 20px;">${escape(title)}</h1>${paragraphs.map(p=>`<p style="font-size:16px;line-height:1.6;margin:0 0 16px;white-space:pre-line;">${escape(p)}</p>`).join('')}${action?`<p style="margin:24px 0;"><a href="${escape(action.url)}" style="display:inline-block;background:#075d83;color:#ffffff;padding:14px 22px;border-radius:8px;text-decoration:none;font-weight:bold;">${escape(action.label)}</a></p>`:''}${providerNote?`<p style="font-size:13px;line-height:1.6;color:#475569;">${escape(providerNote)}</p>`:''}</td></tr><tr><td style="padding:20px 24px;border-top:1px solid #dce5ef;font-size:13px;line-height:1.6;color:#475569;">For invoice questions, contact the merchant.<br />openTILL Payments support: <a href="mailto:${PAYMENTS_SUPPORT_EMAIL}" style="color:#075d83;">${PAYMENTS_SUPPORT_EMAIL}</a><br /><a href="${PAYMENTS_SITE_URL}" style="color:#075d83;">main.opentill.io</a></td></tr></table></td></tr></table></body></html>`;
  return {text,html};
}

export function paymentInvoiceEmail({invoiceNumber,merchantName,amountUsd,currency='USD',provider,paymentUrl,recurringTerms}){
  const label=providerLabels[provider];
  if(!label)throw new TypeError('A supported invoice payment provider is required');
  const code=normalizeCurrency(currency);if(!code||code!=='USD'&&provider!=='stripe')throw new TypeError('Invoice provider must support this currency');
  const url=secureInvoiceUrl(paymentUrl);
  return renderEmail({title:`Invoice ${invoiceNumber} from ${merchantName||'your merchant'}`,provider,paragraphs:[
    `Amount: ${amountUsd} ${code}`,
    ...(recurringTerms?[`Recurring terms: ${recurringTerms}`]:[]),
    `Pay securely with ${label}.`,
    ...(recurringTerms?['Automatic billing begins only after you explicitly authorize these terms, complete the first payment and finish the separate card setup.']:[])
  ],action:{label:'Review and pay invoice',url}});
}

export function recurringPaymentReceiptEmail({invoiceNumber,amountUsd}){
  return renderEmail({title:`Receipt ${invoiceNumber}`,provider:'north',paragraphs:[
    `Your authorized recurring payment of ${amountUsd} USD was approved.`,
    `Invoice: ${invoiceNumber}`,
    'Manage/cancel future billing using the original invoice payment link, or contact the merchant.'
  ]});
}
