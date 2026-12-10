import {SUPPORTED_SOLANA_TOKENS} from '../../shared/supported-solana-tokens.js';
import {DUC_LOGO_URL} from './smpfConstants';

export const SOL_TOKEN_IMAGE = '/tokens/sol.svg';
export function knownWalletToken(mint, settings) {
  if (mint === 'SOL') return {symbol: 'SOL', name: 'Solana', image: SOL_TOKEN_IMAGE};
  if (mint && mint === settings?.verified_duc_mint) return {symbol: '$DUC', name: 'Digital Utility Credit', image: DUC_LOGO_URL};
  if (settings?.default_network && settings.default_network !== 'mainnet') return null;
  return SUPPORTED_SOLANA_TOKENS.find(token => token.mint === mint) || null;
}
