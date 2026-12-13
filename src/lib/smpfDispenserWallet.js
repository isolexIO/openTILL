import {Keypair, PublicKey} from '@solana/web3.js';
import {verifiedOnrampWallet} from './ducOnramp.js';

const api = async () => (await import('../api/openTILLClient.js')).openTILL;
const store = async () => import('./smpfWalletStore.js');

function publicAddress(value) {
  if (typeof value !== 'string') return null;
  try { return new PublicKey(value.trim()).toBase58(); } catch { return null; }
}

function identifier(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return normalized;
  if (/^[+\d\s().-]+$/.test(normalized)) {
    const digits = normalized.replace(/\D/g, '');
    if (/^\d{7,15}$/.test(digits)) return digits;
  }
  return null;
}

function assertRealSession(user) {
  if (user?.is_impersonating || user?.demo_session || user?.is_demo || user?.merchant_id === 'demo') {
    throw new Error('Exit the demo or merchant preview before buying DUC with an SMPF wallet.');
  }
}

function eligible(record, context) {
  const address = publicAddress(record?.address);
  if (!address || !record?.backup) return false;
  if (context.kind === 'customer') return record.user_id === context.ownerId && address === context.boundAddress;
  return record.user_id === context.ownerId || (!record.user_id && address === context.boundAddress);
}

function sameIdentity(a, b) {
  return a?.kind === b.kind && a?.identityId === b.identityId && a?.ownerId === b.ownerId && a?.boundAddress === b.boundAddress;
}

// Dependency injection keeps account isolation and key cleanup independently testable.
export function createSMPFDispenserWallet({
  getUser = async () => (await api()).auth.me(),
  isPreview = async () => (await api()).auth.isMerchantPreview(),
  getVerifiedWallet = async () => {
    const {data} = await (await api()).functions.invoke('getDUCOnrampWallet', {});
    return data;
  },
  verifyCustomer = async ({customerId, customerKey, sessionPin}) => {
    const {data} = await (await api()).functions.invoke('customerAuth', sessionPin === undefined
      ? {action:'wallet_login',customer_id:customerId}
      : {action:'login',identifier:customerKey,pin:sessionPin});
    return data;
  },
  listWallets = async ownerId => (await store()).listWallets(ownerId),
  getWallet = async address => (await store()).getWallet(address),
  decryptWallet = async (backup, password) => (await import('./smpfCrypto.js')).decryptWallet(backup, password),
} = {}) {
  async function identity(customerContext) {
    if (await isPreview()) throw new Error('Exit merchant preview before using an SMPF wallet.');
    let user;
    try { user = await getUser(); }
    catch (error) { if (!customerContext || error.status !== 401) throw error; }
    assertRealSession(user);
    if (customerContext) {
      const {customerId,customerKey,sessionPin,walletAddress} = customerContext;
      const boundAddress = publicAddress(walletAddress), normalized = identifier(customerKey);
      // The role is an early UI guard only. Re-authenticate with the portal and
      // check the exact customer every time, including after local decryption.
      const walletSession = sessionPin === undefined && user?.role === 'customer' && !!user.id;
      const pinSession = typeof sessionPin === 'string' && /^\d{4,12}$/.test(sessionPin);
      if (typeof customerId !== 'string' || !customerId || !normalized || !boundAddress || (!walletSession && !pinSession)) {
        throw new Error('Sign in to your customer portal again before using its SMPF wallet.');
      }
      const verified = await verifyCustomer(customerContext);
      const customer = verified?.customer;
      if (!verified?.success || customer?.id !== customerId || ![identifier(customer.email),identifier(customer.phone)].includes(normalized)) {
        throw new Error('Customer session changed. Reopen the dispenser from your wallet.');
      }
      return {kind:'customer',identityId:customerId,ownerId:customerKey,boundAddress};
    }
    if (typeof user?.id !== 'string' || !user.id) throw new Error('Sign in to use the SMPF wallet saved to your account.');
    let boundAddress = publicAddress(user.smpf_wallet_address || user.solana_wallet_address || user.wallet_address);
    if (!boundAddress) {
      // Wallet-only accounts may have an ownership-verified login wallet without
      // a profile field. Never replace a failed verification with an older local key.
      const verifiedAddress = publicAddress(verifiedOnrampWallet(await getVerifiedWallet()));
      if (!verifiedAddress) throw new Error('Your verified Solana wallet address is invalid. Reconnect your wallet.');
      const freshUser = await getUser();
      assertRealSession(freshUser);
      if (await isPreview() || freshUser?.id !== user.id || publicAddress(freshUser.smpf_wallet_address || freshUser.solana_wallet_address || freshUser.wallet_address)) {
        throw new Error('Account or wallet changed while verifying its binding. Refresh the SMPF wallet selection.');
      }
      boundAddress = verifiedAddress;
    }
    return {kind:'platform',identityId:user.id,ownerId:user.id,boundAddress};
  }

  async function loadSMPFDispenserWallets(customerContext = null) {
    const context = await identity(customerContext);
    // Never pass an absent owner: the underlying store otherwise returns every user's wallet.
    const records = await listWallets(context.ownerId);
    const wallets = (Array.isArray(records) ? records : []).filter(record => eligible(record, context))
      .map(record => ({address:publicAddress(record.address)}));
    wallets.sort((a,b) => Number(b.address === context.boundAddress) - Number(a.address === context.boundAddress));
    return {...context,wallets};
  }

  async function signSMPFDispenserTransaction({transaction,address,password,context,customerContext = null}) {
    if (typeof password !== 'string' || !password) throw new Error('Enter your SMPF wallet password to approve this purchase.');
    const selected = publicAddress(address), current = await identity(customerContext);
    if (!selected || !sameIdentity(context,current)) throw new Error('Account or wallet changed. Request a fresh purchase quote.');
    if (transaction?.feePayer?.toBase58() !== selected || typeof transaction.partialSign !== 'function') throw new Error('Purchase transaction does not belong to the selected SMPF wallet.');
    const saved = await getWallet(selected);
    if (!eligible(saved,current)) throw new Error('Restore this SMPF wallet in your own account on this device first.');
    let recovered, keypair;
    try {
      recovered = await decryptWallet(saved.backup,password);
      if (recovered.address !== selected || !(recovered.secretKey instanceof Uint8Array)) throw new Error('The backup does not match the selected SMPF wallet.');
      keypair = Keypair.fromSecretKey(recovered.secretKey);
      if (keypair.publicKey.toBase58() !== selected) throw new Error('The backup key does not match the selected SMPF wallet.');
      const fresh = await identity(customerContext);
      if (!sameIdentity(current,fresh) || !eligible(await getWallet(selected),fresh)) throw new Error('Account or wallet changed while unlocking. Request a fresh quote.');
      // Only add the buyer signature. Preserve the vault's existing signature.
      transaction.partialSign(keypair);
      return transaction;
    } finally {
      keypair?.secretKey.fill(0);
      recovered?.secretKey?.fill(0);
      if (recovered) recovered.secretKeyB64 = '';
    }
  }

  return {loadSMPFDispenserWallets,signSMPFDispenserTransaction};
}

export const {loadSMPFDispenserWallets,signSMPFDispenserTransaction} = createSMPFDispenserWallet();
