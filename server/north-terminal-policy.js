import {fail} from './workflow-store.js';

// North confirmed on 2026-12-01 that the Embedded Checkout Ingenico bridge is
// not production-ready. Merchant settings cannot substitute for an implemented
// and certified direct SI Cloud connector. Demo simulation has its own routes.
export function northTerminalStatus() {
  return {
    terminal_ready: false,
    terminal_status: 'integration_required',
    terminal_integration: 'ingenico_si_cloud',
    terminal_reason: 'North in-person payments require the direct Ingenico SI Cloud integration and certification with a provisioned test terminal. The Embedded Checkout terminal bridge is not available for production.'
  };
}

export function requireNorthTerminalIntegration() {
  throw fail(503, northTerminalStatus().terminal_reason, 'NORTH_TERMINAL_INTEGRATION_REQUIRED');
}
