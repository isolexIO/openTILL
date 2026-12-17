// Format checks only. An approved merchant profile is still required to test a checkout.
export function checkoutKeyIssue(key,checkoutId){
 if(typeof key!=='string'||!key)return 'Enter the full private production API key.';
 if(key.length<12||/\.{3}|…|•{2,}|\*{3,}/u.test(key))
  return 'North’s Key Prefix is abbreviated. Use the full private production API key from secure storage or request secure access from North.';
 if(key.length>4096||/[\s\x00-\x1f\x7f]/.test(key)||/^https?:\/\//i.test(key)||key.toLowerCase()===checkoutId?.toLowerCase())
  return 'Enter only the full private production API key. Check for spaces, links or a copied checkout ID.';
 return '';
}
