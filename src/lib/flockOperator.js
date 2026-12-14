export const flockLogin = '/Login?flock=1';
export const flockDashboard = '/FlockDashboard';

// Old invitation bookmarks now open the same sign-in page as every other role.
// Only carry a well-formed activation fragment. Never forward arbitrary redirects.
export function operatorLoginTarget(hash) {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('invite');
  return /^[a-f0-9]{64}$/.test(token || '') ? flockLogin + '#invite=' + token : flockLogin;
}
