import test from 'node:test';
import assert from 'node:assert/strict';
import { connectedWalletAddress, standardWalletAddress, selectSmpfBinding, walletView } from '../../src/lib/walletSource.js';

const smpf = '6ctYd7DDUv8puUNWRHj1i7xt4xMZc5tPaH2CbsoLSMPF';
const external = '8RWipAdJDVsK68ZExHRcJU77smhrnxayT5omWjLYhhtj';
const localWallet = { address: smpf, user_id: 'owner' };

test('switching to a connected wallet cannot retain access to the SMPF signer', () => {
  const local = walletView({source:'smpf', smpfAddress:smpf, connectedAddress:external, localWallet});
  assert.equal(local.address, smpf);
  assert.equal(local.localWallet, localWallet);
  const connected = walletView({source:'connected', smpfAddress:smpf, connectedAddress:external, localWallet});
  assert.equal(connected.address, external);
  assert.equal(connected.localWallet, null);
  assert.equal(connected.canManageLocalKeys, false);
  assert.equal(walletView({source:'connected', smpfAddress:smpf, connectedAddress:smpf, localWallet}).localWallet, null);
});

test('disconnect never falls back to the SMPF address under the connected label', () => {
  const view = walletView({source:'connected', smpfAddress:smpf, connectedAddress:'', localWallet});
  assert.equal(view.address, '');
  assert.equal(view.localWallet, null);
  assert.equal(walletView({source:'smpf', smpfAddress:external, localWallet}).localWallet, null);
});

test('only a live provider public key qualifies as connected', () => {
  assert.equal(connectedWalletAddress({publicKey:{toString:()=>external}}), external);
  assert.equal(connectedWalletAddress({isConnected:false, publicKey:{toString:()=>external}}), '');
  assert.equal(connectedWalletAddress({wallet_address:external}), '');
  assert.equal(connectedWalletAddress({publicKey:{toString:()=> 'not-an-address'}}), '');
  assert.equal(connectedWalletAddress({get publicKey(){throw Error('wallet unavailable');}}), '');
});

test('Wallet Standard account switches and disconnects invalidate the previously displayed account', () => {
  const wallet = {accounts:[{address:smpf, chains:['solana:mainnet']}]};
  assert.equal(standardWalletAddress(wallet), smpf);
  wallet.accounts = [{address:external, chains:['solana:mainnet']}];
  assert.equal(standardWalletAddress(wallet), external);
  wallet.accounts = [{address:external, chains:['eip155:1']}];
  assert.equal(standardWalletAddress(wallet), '');
  wallet.accounts = [];
  assert.equal(standardWalletAddress(wallet), '');
});

test('SMPF source requires a typed binding or keystore provenance, not an external payout/login address', () => {
  assert.equal(selectSmpfBinding({id:'owner', smpf_wallet_address:smpf}), smpf);
  assert.equal(selectSmpfBinding({id:'owner', pos_settings:{smpf_wallet:smpf,smpf_verified:true}}), smpf);
  assert.equal(selectSmpfBinding({id:'owner', wallet_address:external,solana_wallet_address:external}, [], external), '');
  assert.equal(selectSmpfBinding({id:'owner'}, [], smpf), '');
  assert.equal(selectSmpfBinding({id:'owner', solana_wallet_address:smpf}, [localWallet]), smpf);
  assert.equal(selectSmpfBinding({id:'someone-else', solana_wallet_address:smpf}, [localWallet]), '');
  assert.equal(selectSmpfBinding({id:'owner'}, [localWallet], smpf), smpf);
  assert.equal(selectSmpfBinding({id:'owner'}, [{address:smpf,user_id:null}], smpf), '');
});
