// BIP39 English phrase + Solana BIP44 account 0. No network or persistence.
import { generateMnemonic, validateMnemonic, mnemonicToSeed } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { derivePath } from 'ed25519-hd-key';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

export const RECOVERY_PATH = "m/44'/501'/0'/0'";
export function normalizePhrase(value) {
  return String(value || '').normalize('NFKD').trim().toLowerCase().split(/\s+/).join(' ');
}
export async function walletFromPhrase(value, expectedAddress) {
  const phrase = normalizePhrase(value);
  if (![12, 24].includes(phrase.split(' ').length) || !validateMnemonic(phrase, wordlist)) {
    throw new Error('Enter a valid 12- or 24-word recovery phrase in the correct order.');
  }
  const seed = await mnemonicToSeed(phrase);
  let key;
  try {
    const hex = Array.from(seed, b => b.toString(16).padStart(2, '0')).join('');
    key = derivePath(RECOVERY_PATH, hex).key;
    const pair = nacl.sign.keyPair.fromSeed(key);
    const address = bs58.encode(pair.publicKey);
    if (expectedAddress && address !== expectedAddress) {
      pair.secretKey.fill(0);
      throw new Error('These recovery words belong to a different wallet than the one linked to your account.');
    }
    let binary = '';
    for (const b of pair.secretKey) binary += String.fromCharCode(b);
    return { address, secretKeyB64: btoa(binary), secretBytes: pair.secretKey };
  } finally {
    seed.fill(0);
    key?.fill(0);
  }
}
export async function createRecoveryWallet() {
  const mnemonic = generateMnemonic(wordlist, 128);
  const wallet = await walletFromPhrase(mnemonic);
  wallet.secretBytes.fill(0);
  return { address: wallet.address, secretKeyB64: wallet.secretKeyB64, mnemonic };
}
