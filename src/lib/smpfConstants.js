// Hardcoded $DUC branding + presale constants. The on-chain Metaplex metadata
// fetch is unreliable across public RPCs, so the official $DUC logo is pinned
// here to guarantee it always renders in the wallet and token views.

export const DUC_LOGO_URL =
  '/duc-token.png';

export const DUC_PRESALE_URL = '/DUCDispenser';

export const DUC_NAME = 'Digital Utility Credit';
export const DUC_SYMBOL = 'DUC';

// Jupiter referral link (admin referral). Used by the wallet Swap tile so the
// platform earns referral fees when users trade on Jupiter.
export const JUPITER_REFERRAL_LINK = 'https://jup.ag/swap?ref=opentill';
