import {fail} from './workflow-store.js';

// Order is the in-person POS entity. OnlineOrder and Invoice use separate,
// capability-authorized checkout routes. Keep historical confirmation paths
// available; this guard only prevents a new hosted card checkout.
export function assertHostedCheckoutChannel(type) {
  if (type === 'order') throw fail(409,
    'POS card payments require a connected payment terminal. Hosted checkout is available for online orders and invoices only.',
    'POS_TERMINAL_REQUIRED');
}
