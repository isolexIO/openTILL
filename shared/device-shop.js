import {DEVICE_CATEGORIES, TERMINAL_MSPS, TERMINAL_CATALOG, mergeTerminalCatalog, publicDevice} from './terminal-catalog.js';

export const shopCategories = Object.freeze(Object.fromEntries(
  Object.entries(DEVICE_CATEGORIES).filter(([key]) => key !== 'card_readers')
));

// Public URLs use the program name. Provider IDs remain internal to the catalog.
export function readerCatalogName(processor) {
  if (!Object.hasOwn(TERMINAL_MSPS,processor)) return null;
  return processor === 'stripe' ? 'readers-opentill-pay' : 'readers-' + processor;
}

export function shopCategory(category) {
  return Object.hasOwn(shopCategories, category) ? category : 'all';
}

export function isShopProduct(product) {
  if (product.is_active !== true || product.category === 'card_readers') return false;
  if (!Object.hasOwn(TERMINAL_MSPS, product.provider)) return true;
  // Older reader listings also used "terminals". Allow only confirmed provider workstations.
  return product.category === 'terminals' && TERMINAL_CATALOG.some(item =>
    item.category === 'terminals' && item.provider === product.provider && item.model === product.model);
}

export function catalogDevices(records, processor = null) {
  if (processor !== null && !Object.hasOwn(TERMINAL_MSPS, processor)) return [];
  return mergeTerminalCatalog(records)
    .filter(product => processor === null ? isShopProduct(product)
      : product.is_active === true && product.category === 'card_readers' && product.provider === processor)
    .map(publicDevice)
    .sort((a, b) => Number(b.sort_order || 0) - Number(a.sort_order || 0));
}
