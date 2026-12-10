const BASE_ORIGIN = 'https://main.opentill.io';

// Return only HTTPS destinations or root-relative paths that stay on the current origin.
export function safeWalletAdUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(value)) return null;
  if (/%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(value)) return null;
  const relative = value.startsWith('/') && !value.startsWith('//');
  if (!relative && !/^https:\/\//i.test(value)) return null;
  try {
    const parsed = new URL(value, BASE_ORIGIN);
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) return null;
    if (relative && parsed.origin !== BASE_ORIGIN) return null;
    return value;
  } catch { return null; }
}
