// Employee operational fields remain available to already-authorized callers.
// Authentication material is never part of generic staff records, even for an
// owner/admin. Dedicated workflows return only the proof/version they require.
const hidden = new Set(['pin', 'pinhash', 'pinversion', 'password', 'passwordhash', 'passwordsalt', 'salt', 'token', 'tokenhash', 'sessiontoken', 'accesstoken', 'refreshtoken', 'authtoken', 'authorization', 'credentials', 'staffproof', 'stripestaffproof', 'challenge', 'challengehash']);
const secretKey = key => {
  const value = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return hidden.has(value) || /password|privatekey|secret|nonce/.test(value) || /(?:pin|session|auth|refresh|access|reset|verification|activation).*token/.test(value);
};
export function publicEmployee(value) {
  if (Array.isArray(value)) return value.map(publicEmployee);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !secretKey(key)).map(([key, item]) => [key, publicEmployee(item)]));
}
export const publicEntityRecord = (entity, record) => entity === 'Employee' ? publicEmployee(record) : record;

// MySQL errors can contain the complete attempted JSON query (including a hash
// or nonce). Preserve intentional validation errors; never forward raw storage
// failures from a staff-authentication workflow to the general error logger.
export function staffWorkflowError(error) {
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) return error;
  return Object.assign(new Error('Staff authorization is temporarily unavailable. Please retry or contact Support.'), {status: 503});
}
