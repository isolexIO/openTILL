import { flockDashboard } from './flockOperator.js';

export function authDestination(user) {
  if (user?.role === 'customer' && user.flock_signup === true && user.flock_operator === true) return flockDashboard;
  switch (user?.role) {
    case 'super_admin': case 'root_admin': case 'admin': return '/SuperAdmin';
    case 'builder': return '/BuilderDashboard';
    case 'ambassador': case 'dealer_admin': return '/DealerDashboard';
    case 'merchant_owner': case 'merchant_admin': case 'merchant_manager': return '/SystemMenu';
    case 'driver': case 'delivery': return '/DriverDashboard';
    case 'kitchen': return '/KitchenDisplay';
    case 'staff': case 'employee': {
      let profile = user.profile || {};
      if (typeof profile === 'string') { try { profile = JSON.parse(profile); } catch { profile = {}; } }
      const staffRole = user.staff_role || profile?.staff_role;
      if (staffRole === 'kitchen') return '/KitchenDisplay';
      if (staffRole === 'delivery' || staffRole === 'driver') return '/DriverDashboard';
      return '/POS';
    }
    case 'cashier': case 'manager': return '/POS';
    case 'customer': return '/CustomerPortal';
    default: return '/Home';
  }
}

// Enrollment and wallet linking must remain available to an existing session.
export function loginRedirect(user, pathname, search = '', hash = '') {
  if (!user || !['/Login', '/EmailLogin', '/PinLogin', '/WalletLoginPage', '/DealerLogin', '/MagicLogin'].some(path => path.toLowerCase() === pathname.toLowerCase())) return null;
  const query = new URLSearchParams(search);
  if (query.get('linkEvm') === '1' || query.get('token') || query.get('invite') || new URLSearchParams(hash.replace(/^#/, '')).get('invite')) return null;
  if (query.get('flock') === '1') return user.flock_operator === true ? flockDashboard : null;
  return authDestination(user);
}
