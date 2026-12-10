import {extractMessageSignature} from './mobileWallet.js';

export function createSeekerLogin({link, config}) {
 let authorization;
 return {
  async signIn(getChallenge) {
   try {
    return await link.transact(config, async wallet => {
     const result = await wallet.authorize({chain: 'solana:mainnet', ...(authorization ? {authToken: authorization.authToken} : {})});
     const account = result.accounts?.[0];
     if (!account?.address || !account.publicKey) throw Error('Seeker returned no account.');
     const {message} = await getChallenge(account.address);
     const payload = new TextEncoder().encode(message);
     const [signed] = await wallet.signMessages({addresses: [account.address], payloads: [payload]});
     const signature = extractMessageSignature(signed, payload, {toBytes: () => account.publicKey});
     authorization = result;
     return {address: account.address, message, signature};
    }, authorization?.walletUriBase ? {walletUriBase: authorization.walletUriBase} : undefined);
   } catch (error) {
    if (error.code === 'authorization-declined') authorization = undefined;
    throw error;
   }
  },
  async disconnect() { authorization = undefined; }
 };
}
