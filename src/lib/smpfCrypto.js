// Local, non-custodial wallet backup cryptography.
// Uses audited Web Crypto primitives: PBKDF2-SHA256 for key derivation and
// AES-256-GCM for authenticated encryption. No proprietary cryptography.

import {validateWalletKey} from './smpfKeyIntegrity.js';
const enc = new TextEncoder();
const dec = new TextDecoder();

export function bufToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function b64ToBuf(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function b64ToUtf8(b64) {
  return dec.decode(b64ToBuf(b64));
}

export function utf8ToB64(str) {
  return bufToB64(enc.encode(str));
}

// OWASP 2023 recommends ≥ 600,000 iterations for PBKDF2-SHA256 to resist
// offline brute-force attacks on encrypted backups. Backward compatible:
// decryptWallet reads the iteration count stored in each backup blob, so
// older backups encrypted with fewer iterations still decrypt correctly.
const ITERATIONS = 600000;

async function deriveKey(password, salt, iterations = ITERATIONS) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Encrypts the 64-byte Ed25519 secret key (plus address metadata) into a
// versioned, portable backup blob. Only ciphertext leaves the device.
export async function encryptWallet(secretKeyBytes, password, address) {
  validateWalletKey(secretKeyBytes,address);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const payload = enc.encode(JSON.stringify({ address, secretKey: bufToB64(secretKeyBytes) }));
  let ciphertext;try{ciphertext=new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payload));}finally{payload.fill(0);}
  return {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: ITERATIONS,
    salt: bufToB64(salt),
    iv: bufToB64(iv),
    ciphertext: bufToB64(ciphertext),
    createdAt: new Date().toISOString(),
  };
}

export async function decryptWallet(backup, password) {
  if (!backup || backup.version !== 1 || backup.kdf && backup.kdf !== 'PBKDF2-SHA256') throw new Error('Unsupported backup format');
  const iterations=backup.iterations??ITERATIONS;
  if(!Number.isInteger(iterations)||iterations<1||iterations>2000000||typeof backup.ciphertext!=='string'||backup.ciphertext.length>16384)throw new Error('Invalid backup encryption parameters');
  const salt = b64ToBuf(backup.salt);
  const iv = b64ToBuf(backup.iv);
  if(salt.length!==16||iv.length!==12)throw new Error('Invalid backup encryption parameters');
  const key = await deriveKey(password, salt, iterations);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, b64ToBuf(backup.ciphertext));
  } catch {
    throw new Error('Incorrect wallet password or corrupted backup');
  }
  let secretKey;
  try{
    const data=JSON.parse(dec.decode(plain));secretKey=b64ToBuf(data.secretKey);
    if(typeof data.address!=='string'||!data.address)throw new Error('Backup address is missing');
    validateWalletKey(secretKey,data.address);
    return {address:data.address,secretKeyB64:data.secretKey,secretKey};
  }catch(e){secretKey?.fill(0);throw e;}finally{new Uint8Array(plain).fill(0);}
}

// Verify a backup file can be read and decrypted with the given password.
export async function verifyBackupFile(fileText, password) {
  if(typeof fileText!=='string'||fileText.length>65536)throw new Error('Choose an SMPF encrypted backup file smaller than 64 KB');
  let backup;try{backup=JSON.parse(fileText);}catch{throw new Error('This is not an SMPF encrypted backup file');}
  const result = await decryptWallet(backup, password);
  if (!result.address || result.address.length < 32) {
    throw new Error('Backup does not contain a valid Solana address');
  }
  return result;
}
