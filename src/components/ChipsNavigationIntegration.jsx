import React from 'react';
import ChipsMerchantWorkspace from './merchant/ChipsMerchantWorkspace.jsx';
import ChipsAdminWorkspace from './admin/ChipsAdminWorkspace.jsx';

/**
 * Integration boundary for the application's existing authenticated shell.
 * Caller must supply merchantId and platform-admin status from trusted session
 * state, never URL parameters or client-editable local storage.
 *
 * Add a menu item to the actual sidebar that selects 'chips-merchant' or
 * 'chips-admin'. Render <ChipsNavigationIntegration ... /> in the existing
 * authenticated content area for those selections.
 */
export default function ChipsNavigationIntegration({
  activeView,
  merchantId,
  isPlatformAdmin = false,
  onNavigate
}) {
  const merchantAvailable = typeof merchantId === 'string' && merchantId.length > 0;
  const adminAvailable = isPlatformAdmin === true;
  if (!merchantAvailable && !adminAvailable) return null;

  const showMerchant = activeView === 'chips-merchant';
  const showAdmin = activeView === 'chips-admin';
  return <section aria-label="Chips navigation integration">
    <nav aria-label="Chips navigation">
      {merchantAvailable && <button type="button"
        aria-current={showMerchant ? 'page' : undefined}
        onClick={() => onNavigate?.('chips-merchant')}>Merchant Chips</button>}
      {adminAvailable && <button type="button"
        aria-current={showAdmin ? 'page' : undefined}
        onClick={() => onNavigate?.('chips-admin')}>Chips Administration</button>}
    </nav>
    {showMerchant && merchantAvailable &&
      <ChipsMerchantWorkspace merchantId={merchantId}/>}
    {showAdmin && adminAvailable && <ChipsAdminWorkspace/>}
  </section>;
}
