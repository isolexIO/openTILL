// Solana base58 is case-sensitive; I, O, 0 and l cannot occur.
export function validateVanity(mode, value) {
  if (!['prefix', 'suffix', 'none'].includes(mode)) throw new Error('Choose prefix, suffix, or standard.');
  if (mode !== 'none' && !/^[1-9A-HJ-NP-Za-km-z]{1,4}$/.test(value)) throw new Error('Use 1–4 characters. Solana addresses cannot contain 0, O, I, or lowercase l.');
}
export function vanityMatches(address, mode, value) {
  return mode === 'none' || (mode === 'prefix' ? address.startsWith(value) : address.endsWith(value));
}
