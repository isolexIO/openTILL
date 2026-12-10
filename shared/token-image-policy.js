// Metadata is display-only. Never render token-supplied HTML or executable URLs.
const MAX_URL_LENGTH = 2048;
const INVALID_URL_CHARS = /[\u0000-\u0020\u007f\\]|%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i;

function publicHttps(value, allowLocalPath) {
  if (typeof value !== 'string') return null;
  let url = value.trim();
  if (!url || url.length > MAX_URL_LENGTH || INVALID_URL_CHARS.test(url)) return null;
  if (/^ipfs:\/\//i.test(url)) {
    const path = url.replace(/^ipfs:\/\/(?:ipfs\/)?/i, '');
    if (!/^[a-zA-Z0-9]{32,120}(?:[/?#]|$)/.test(path)) return null;
    url = `https://ipfs.io/ipfs/${path}`;
  } else if (/^ar:\/\//i.test(url)) {
    const path = url.slice(5);
    if (!/^[\w-]{43}(?:[/?#]|$)/.test(path)) return null;
    url = `https://arweave.net/${path}`;
  }
  if (allowLocalPath && url.startsWith('/') && !url.startsWith('//')) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    // Token metadata must not cause requests to local network services.
    if (!host.includes('.') || host.endsWith('.localhost') || host.endsWith('.local') || host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
    return parsed.href;
  } catch { return null; }
}

export function normalizeTokenImageUrl(value) {
  return publicHttps(value, true);
}

export function normalizeTokenMetadataUri(value) {
  return publicHttps(value, false);
}
