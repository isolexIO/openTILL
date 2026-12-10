// Display only. Every Stripe operation independently verifies the merchant,
// owner/admin authority, gateway configuration and provider requirements.
export function stripeSetupVisible(merchant, enabled) {
  // Incomplete business details belong in setup guidance, not a hidden tab.
  // The server's eligible flag still requires a valid legal country before Connect.
  return enabled===true&&!!merchant&&merchant.status==='active'&&merchant.is_demo!==true&&!merchant.demo_session_id;
}

export function stripeSetupControls(status) {
  const canConnect=status?.eligible===true&&status?.enabled===true&&status?.configured===true&&status?.can_manage===true;
  return {canConnect,canRegister:canConnect&&status.connected===true&&!!status.location_id,canRoute:canConnect&&status.ready===true&&status.chip_active===true};
}
