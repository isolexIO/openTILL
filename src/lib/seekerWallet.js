import {createNostrSeekerLink} from '@solana-mobile/seeker-connect-web';
import {createSeekerLogin} from './seekerLogin.js';
export const seekerWallet = createSeekerLogin({link:createNostrSeekerLink(),config:{
 identity:{name:'openTILL SMPF Wallet',uri:globalThis.location?.origin || 'https://main.opentill.io',icon:'/duc-token.png'},
 relayDomain:'relay.solanamobile.com',chain:'solana:mainnet',
}});
