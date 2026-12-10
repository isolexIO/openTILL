import { BaseMessageSignerWalletAdapter, WalletReadyState, WalletConnectionError, WalletSignMessageError, WalletSignTransactionError } from '@solana/wallet-adapter-base';
import { transact } from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import { PublicKey } from '@solana/web3.js';
import { Buffer } from 'buffer';
import { createMobileWalletProvider } from './mobileWallet.js';

// Match wallet-adapter-react's mobile name so it uses this adapter rather
// than inserting its older built-in MWA implementation alongside ours.
export const MOBILE_WALLET_NAME = 'Mobile Wallet Adapter';

export class OpenTillMobileWalletAdapter extends BaseMessageSignerWalletAdapter {
  name = MOBILE_WALLET_NAME;
  url = 'https://wallets.solanamobile.com/';
  icon = 'https://main.opentill.io/duc-token.png';
  supportedTransactionVersions = new Set(['legacy', 0]);
  _connecting = false;

  constructor({ provider } = {}) {
    super();
    globalThis.Buffer ||= Buffer;
    this.provider = provider || createMobileWalletProvider({
      transact, PublicKey,
      identity: { name: 'openTILL SMPF Wallet', uri: globalThis.location?.origin || 'https://main.opentill.io', icon: '/duc-token.png' },
    });
    this.provider.on('disconnect', () => this.emit('disconnect'));
  }
  get readyState() {
    return /Android/i.test(globalThis.navigator?.userAgent || '') && globalThis.isSecureContext
      ? WalletReadyState.Loadable : WalletReadyState.Unsupported;
  }
  get publicKey() { return this.provider.publicKey; }
  get connecting() { return this._connecting; }
  // Never open a wallet without a user tap during provider auto-connect.
  async autoConnect() {}
  async connect() {
    if (this.connected || this._connecting) return;
    this._connecting = true;
    try {
      await this.provider.connect();
      this.emit('connect', this.publicKey);
    } catch (cause) {
      const error = new WalletConnectionError(cause.message, cause);
      this.emit('error', error);
      throw error;
    } finally { this._connecting = false; }
  }
  async signInWithChallenge(getChallenge) {
    if (this._connecting) throw new WalletConnectionError('A wallet request is already open.');
    this._connecting = true;
    try {
      const signed = await this.provider.signIn(getChallenge);
      this.emit('connect', this.publicKey);
      return signed;
    } catch (cause) {
      const error = new WalletSignMessageError(cause.message, cause);
      this.emit('error', error); throw error;
    } finally { this._connecting = false; }
  }
  async disconnect() { await this.provider.disconnect(); }
  async signMessage(message) {
    try { return (await this.provider.signMessage(message)).signature; }
    catch (cause) {
      const error = new WalletSignMessageError(cause.message, cause);
      this.emit('error', error); throw error;
    }
  }
  async signTransaction(transaction) {
    try { return await this.provider.signTransaction(transaction); }
    catch (cause) {
      const error = new WalletSignTransactionError(cause.message, cause);
      this.emit('error', error); throw error;
    }
  }
}
