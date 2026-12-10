import nacl from 'tweetnacl';

// Shared provider for the HTTPS website and its Android WebView shell.
export function extractMessageSignature(signed, message, publicKey) {
  // Wallets return detached signatures or signatures attached at either end.
  if (signed instanceof Uint8Array && (signed.length === 64 || signed.length === message.length + 64)) {
    const candidates = signed.length === 64 ? [signed] : [signed.slice(-64), signed.slice(0, 64)];
    for (const signature of candidates) {
      if (nacl.sign.detached.verify(message, signature, publicKey.toBytes())) return signature;
    }
  }
  throw Error('The wallet returned an unexpected signed message (response bytes: ' + (signed?.length ?? 0) + '). Please reconnect and try again.');
}

export function createMobileWalletProvider({transact, PublicKey, identity}) {
  let authorization = null;
  const listeners = new Map();
  const emit = (name, value) => { for (const fn of listeners.get(name) || []) fn(value); };
  const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const provider = {
    name: 'Solana Mobile Wallet', isMobileWalletAdapter: true, publicKey: null,
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    off(name, fn) { listeners.get(name)?.delete(fn); },
    async connect() {
      return transact(async wallet => {
        const result = await wallet.authorize({chain: 'solana:mainnet', identity});
        const account = result.accounts?.[0];
        if (!account) throw Error('The mobile wallet returned no account.');
        const previous = provider.publicKey?.toBase58();
        provider.publicKey = new PublicKey(decode(account.address));
        authorization = {token: result.auth_token, address: account.address};
        if (previous && previous !== provider.publicKey.toBase58()) emit('accountChanged', provider.publicKey);
        return {publicKey: provider.publicKey};
      });
    },
    async signIn(getChallenge) {
      // Start association directly from the tap; authorize and sign in one session.
      return transact(async wallet => {
        const result = await wallet.authorize({chain: 'solana:mainnet', identity});
        const account = result.accounts?.[0];
        if (!account) throw Error('The mobile wallet returned no account.');
        const key = new PublicKey(decode(account.address));
        const address = key.toBase58();
        const {message} = await getChallenge(address);
        const payload = new TextEncoder().encode(message);
        const [signed] = await wallet.signMessages({addresses: [account.address], payloads: [payload]});
        const signature = extractMessageSignature(signed, payload, key);
        provider.publicKey = key;
        authorization = {token: result.auth_token, address: account.address};
        return {address, message, signature};
      });
    },
    async disconnect() {
      const token = authorization?.token;
      authorization = null; provider.publicKey = null; emit('disconnect');
      if (token) await transact(wallet => wallet.deauthorize({auth_token: token}));
    },
    async signMessage(message) {
      return withWallet(async (wallet, address) => {
        const [signed] = await wallet.signMessages({addresses: [address], payloads: [message]});
        return {signature: extractMessageSignature(signed, message, provider.publicKey), publicKey: provider.publicKey};
      });
    },
    async signTransaction(transaction) {
      return withWallet(async wallet => {
        const capabilities = await wallet.getCapabilities();
        if (capabilities.features && !capabilities.features.includes('solana:signTransactions')) {
          throw Error('This wallet does not support signing without submission, which token purchases require. Choose another wallet.');
        }
        const [signed] = await wallet.signTransactions({transactions: [transaction]});
        if (!signed) throw Error('The wallet returned no signed transaction.');
        return signed;
      });
    },
    async signAndSendTransaction(transaction) {
      return withWallet(async wallet => {
        const [signature] = await wallet.signAndSendTransactions({transactions: [transaction], commitment: 'confirmed', skipPreflight: false});
        if (!signature) throw Error('The wallet returned no transaction signature. Check your wallet before retrying.');
        return {signature};
      });
    }
  };
  async function withWallet(action) {
    if (!authorization || !provider.publicKey) throw Error('Connect your mobile wallet first.');
    const expected = authorization.address;
    return transact(async wallet => {
      const result = await wallet.authorize({chain: 'solana:mainnet', identity, auth_token: authorization.token, addresses: [expected]});
      if (!result.accounts?.some(account => account.address === expected)) {
        authorization = null; provider.publicKey = null; emit('disconnect');
        throw Error('The wallet account changed. Connect and sign in again.');
      }
      authorization = {token: result.auth_token, address: expected};
      return action(wallet, expected);
    });
  }
  return provider;
}
