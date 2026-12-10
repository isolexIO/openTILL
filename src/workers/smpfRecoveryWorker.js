// Search random BIP39 wallets at account 0. The phrase alone restores a match.
import { createRecoveryWallet } from '../lib/smpfRecovery.js';
import { validateVanity, vanityMatches } from '../lib/smpfVanity.js';
let running = false;
self.onmessage = async ({ data }) => {
  if (data?.type === 'cancel') { running = false; return; }
  if (data?.type !== 'start' || running) return;
  running = true;
  let tested = 0;
  const mode = data.mode, value = String(data.value || '');
  try {
    validateVanity(mode, value);
    while (running) {
      const wallet = await createRecoveryWallet();
      tested++;
      if (!running) break;
      if (vanityMatches(wallet.address, mode, value)) {
        running = false;
        self.postMessage({ type: 'found', ...wallet, tested });
        return;
      }
      if (tested % 5 === 0) self.postMessage({ type: 'progress', tested });
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    self.postMessage({ type: 'cancelled', tested });
  } catch {
    self.postMessage({ type: 'error', error: 'Could not generate a recovery wallet. Check the pattern and try again.' });
  } finally { running = false; }
};
