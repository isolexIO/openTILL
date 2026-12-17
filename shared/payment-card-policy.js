// Prevent accidental submission. Never log, return, retain or hash a matched value.
// This is not a substitute for provider-owned entry or validation of PCI scope.
export const CARD_INPUT_MESSAGE = 'Use the payment provider’s secure form or card reader. Remove card numbers, security codes and card PINs from openTILL fields.';
const prohibited = new Set([
  'pan','fullpan','cardpan','primaryaccountnumber','paymentcardnumber','cardnumber','fullcardnumber',
  'creditcardnumber','debitcardnumber','ccnumber','ccnum','cardno','cardnum','cardnumberraw','rawpan',
  'cvv','cvv2','cvc','cvc2','cidcode','cardcid','csc','cardverificationvalue','cardverificationcode',
  'cardsecuritycode','securitycodecard','cardcvv','cardcvc','cccvv','cccvc','cardcvv2','cardcvc2',
  'cardpin','pinblock','encryptedpinblock','cardpinblock','track1','track2','trackdata','track1data',
  'track2data','fulltrack','fulltrackdata','magstripedata','magneticstripedata','emvtrack2','rawcarddata'
]);
const cardParent = /^(?:card|creditcard|debitcard|paymentcard|carddata|carddetails|paymentmethod)$/;
const normalize = key => key.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g,'');
const matchesKey = (key, card) => prohibited.has(key) || (card && /^(?:number|accountnumber|securitycode|verificationcode|cid|pin|track|pinblock)$/.test(key));
function checksum(digits) {
  let sum=0, twice=false;
  for (let i=digits.length-1;i>=0;i--) {
    let n=digits.charCodeAt(i)-48;
    if (twice) { n*=2; if(n>9)n-=9; }
    sum+=n; twice=!twice;
  }
  return sum%10===0;
}
// Keep non-card numeric identifiers (including UPCs and token amounts) usable.
// Explicit card fields are refused regardless of length or checksum.
const narrative = /(?:note|comment|message|description|memo|instruction|address|feedback|reason|subject|title|content|summary|remark|detail|text|body|prompt|question|answer|name|reference|receipt|label|search|query|extra|metadata|customfield|value|payment|card)s?$/;
const identifier = /(?:id|uuid|barcode|sku|upc|ean|gtin|phone|mobile|timestamp|amount|raw|nonce|signature|token|hash|key|secret|accountnumber|routingnumber|password|passphrase|challenge|salt|proof|mint)$/;
function looksSensitive(text, freeText) {
  if (text.length<5) return false;
  if (/(?:\b(?:cvv2?|cvc2?|card[\s_-]*(?:pin|security[\s_-]*code|verification[\s_-]*code))\s*[:=#-]?\s*\d{3,12}\b|(?:%B|;)\d{12,19}(?:\^|=\d{4}))/i.test(text)) return true;
  if (text.length<12) return false;
  const labelled = /\b(?:card|pan|visa|mastercard|amex)\s*(?:number|no\.?)?\s*[:=#-]?\s*\d/i.test(text);
  for (const match of text.matchAll(/(?<![a-z0-9])\d(?:[ \t\u00a0\u2009\u202f-]?\d){11,18}(?![a-z0-9])/gi)) {
    if (!freeText && !labelled && !/[ \t\u00a0\u2009\u202f-]/.test(match[0])) continue;
    const digits=match[0].replace(/\D/g,'');
    if (labelled || (!/^(\d)\1+$/.test(digits) && checksum(digits))) return true;
  }
  return false;
}

export function hasPaymentCardData(value, {text=false}={}) {
  // JSON and form data only. An iterative walk avoids recursive parser errors.
  const stack=[[value,false,text]];
  while (stack.length) {
    const [item,card,freeText]=stack.pop();
    if (typeof item==='string' || typeof item==='number') {
      if (looksSensitive(String(item).normalize('NFKC'),freeText)) return true;
    } else if (Array.isArray(item)) {
      for (const child of item) stack.push([child,card,freeText]);
    } else if (item && typeof item==='object') {
      for (const key of Object.keys(item)) {
        const child=item[key];
        if (child==null || child==='') continue;
        const normalized=normalize(key);
        // Also handle flat HTML form names like payment[card][number].
        let inside=card;
        for(const part of key.split(/[.[\]]+/).filter(Boolean)) {
          const k=normalize(part);
          if(matchesKey(k,inside)) return true;
          inside=cardParent.test(k);
        }
        if (matchesKey(normalized,card) || looksSensitive(key,true)) return true;
        const scanText = narrative.test(normalized) || (!identifier.test(normalized)
          && (freeText || typeof child === 'string' || inside));
        stack.push([child,inside || cardParent.test(normalized),scanText]);
      }
    }
  }
  return false;
}
