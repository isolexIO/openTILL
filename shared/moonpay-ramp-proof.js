// The same fixed, non-spending message is reviewed in the client and verified by
// the server. Never sign arbitrary provider text as wallet authentication.
export function customerRampMessage({customerId,walletAddress,direction,asset,nonce,expiresAt,provider="MoonPay"}) {
  return [
    'openTILL '+provider+' wallet ownership',
    `Purpose: prepare a ${provider} ${direction} quote for ${asset} on Solana.`,
    `Customer: ${encodeURIComponent(customerId)}`,
    `Wallet: ${walletAddress}`,
    `Nonce: ${nonce}`,
    `Expires: ${expiresAt}`,
    'This proves wallet ownership only. It does not authorize a payment or transfer.',
  ].join('\n');
}
