// Sign the server-issued, expiring challenge exactly as received.
export async function walletProof(request, { address, signMessage, purpose = 'login', invitation, registration, termsAcceptance, isCurrent = () => true }) {
  if (!['login', 'link', 'activate', 'signup', 'clock_in', 'clock_out'].includes(purpose)) throw new Error('Invalid wallet purpose');
  if (!address || typeof signMessage !== 'function') throw new Error('Connect a wallet that supports message signing');
  const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) });
  const challenge = await post('/api/wallet/challenge', { address, purpose, ...(invitation ? { invitation } : {}), ...(registration ? { registration } : {}), ...(termsAcceptance ? { terms_acceptance: termsAcceptance } : {}) });
  if (!challenge?.nonce || typeof challenge.message !== 'string' || !challenge.message) throw new Error('Invalid wallet challenge');
  if (!isCurrent()) throw new Error('Wallet connection changed. Please try again.');
  const signed = await signMessage(new TextEncoder().encode(challenge.message));
  const signature = typeof signed === 'string' ? signed : Array.from(signed);
  if (!isCurrent()) throw new Error('Wallet connection changed. Please try again.');
  const result = await post('/api/wallet/verify', { nonce: challenge.nonce, address, signature });
  if (!isCurrent()) throw new Error('Wallet connection changed. Please try again.');
  if (!result?.success || !result.user || typeof result.token !== 'string' || !result.token) throw new Error('Wallet authentication failed');
  return result;
}
