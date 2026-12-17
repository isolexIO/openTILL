import {authOrigin} from './canonicalAuth.js';
import {isNativeWebShell} from './mobileLaunch.js';
import {utf8ToB64} from './smpfCrypto.js';

export function walletRestoreUrl(origin,address,customer=false){
 const url=new URL(customer?'/CustomerPortal':'/SMPFWalletOnboarding',authOrigin(origin));url.searchParams.set(customer?'wallet':'restore',customer?'restore':'1');
 if(address)url.searchParams.set('address',address);
 return url.href;
}
export function backupFilename(address){return `opentill-smpf-wallet-${address.slice(0,8)}.json`;}

// Only export the encrypted envelope, including for files imported from older devices.
// Never forward other properties of an imported object or of a wallet-store record.
export function backupJSON(backup) {
  const {version, kdf, iterations, salt, iv, ciphertext, createdAt} = backup || {};
  if (version !== 1 || (kdf && kdf !== 'PBKDF2-SHA256') ||
      (iterations != null && (!Number.isInteger(iterations) || iterations < 1 || iterations > 2000000)) ||
      ![salt, iv, ciphertext].every(value => typeof value === 'string' && value.length > 0 && value.length <= 16384)) {
    throw new Error('Prepare the encrypted wallet backup again.');
  }
  const envelope = {version, kdf: kdf || 'PBKDF2-SHA256', iterations, salt, iv, ciphertext};
  if (typeof createdAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(createdAt)) envelope.createdAt = createdAt;
  const json = JSON.stringify(envelope, null, 2);
  if (new TextEncoder().encode(json).length > 65536) throw new Error('The backup exceeds the 64 KB restore limit.');
  return json;
}

// Call synchronously on the download tap. The Android app saves the supplied
// bytes through its system picker. A posted request is not proof of a saved file.
export function downloadBackup(backup, address, root = window) {
  const json = backupJSON(backup);
  const name = backupFilename(address);
  const mime = 'application/json';
  if (isNativeWebShell(root.navigator?.userAgent)) {
    if (root.top !== root || root.location.origin !== 'https://main.opentill.io' ||
        typeof root.OpenTillNative?.postMessage !== 'function') {
      throw new Error('Open the wallet in the main openTILL app window with an up-to-date Android System WebView.');
    }
    try {
      root.OpenTillNative.postMessage(JSON.stringify({action: 'download', name, mime, data: utf8ToB64(json)}));
    } catch {
      throw new Error('Could not open the Android file picker. Tap Download backup file to try again.');
    }
    return;
  }

  const url = root.URL.createObjectURL(new Blob([json], {type: mime}));
  const link = root.document.createElement('a');
  try {
    link.href = url;
    link.download = name;
    root.document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    root.setTimeout(() => root.URL.revokeObjectURL(url), 30000);
  }
}
