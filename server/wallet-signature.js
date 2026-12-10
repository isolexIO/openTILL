import nacl from 'tweetnacl';
import bs58 from 'bs58';

export const isEvmAddress = address => typeof address === 'string' && /^0x[0-9a-fA-F]{40}$/.test(address);
export const normalizeWalletAddress = address => isEvmAddress(address) ? address.toLowerCase() : address;
export function validWalletAddress(address) {
  if (isEvmAddress(address)) return false;
  try { return typeof address === 'string' && bs58.decode(address).length === 32; } catch { return false; }
}
export function validWalletSignature(address, signature) {
  return validWalletAddress(address) && Array.isArray(signature) && signature.length === 64 && signature.every(n => Number.isInteger(n) && n >= 0 && n <= 255);
}
export function verifyWalletSignature(address, message, signature) {
  if (!validWalletAddress(address) || !validWalletSignature(address, signature)) return false;
  try {
    return nacl.sign.detached.verify(new TextEncoder().encode(message), Uint8Array.from(signature), bs58.decode(address));
  } catch { return false; }
}
