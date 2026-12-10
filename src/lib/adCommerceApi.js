const API_BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');
export const AD_MEDIA_MAX_BYTES = 10 * 1024 * 1024;
export const AD_MEDIA_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/ogg';

export async function adCommerceRequest(path, body, {customerSession, method, signal} = {}) {
  const headers = new Headers();
  const token = typeof window === 'undefined' ? null : window.localStorage.getItem('opentill_access_token');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (customerSession) headers.set('X-Ads-Customer-Session', customerSession);
  const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !multipart) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${API_BASE}${path}`, {
    method: method || (body === undefined ? 'GET' : 'POST'), credentials: 'same-origin',
    headers, signal, cache: 'no-store', ...(body === undefined ? {} : {body: multipart ? body : JSON.stringify(body)}),
  });
  const isJSON = response.headers.get('Content-Type')?.includes('application/json');
  const data = isJSON ? await response.json() : null;
  if (!response.ok || !data) {
    const error = new Error(data?.error || data?.message || (response.status === 413 ? 'Choose an image or video smaller than 10 MB.' : `Advertising request failed (${response.status}).`));
    error.status = response.status;
    error.code = data?.code;
    throw error;
  }
  return data;
}

export async function uploadAdMedia(file, options) {
  if (!file || !AD_MEDIA_ACCEPT.split(',').includes(file.type)) throw new Error('Choose a PNG, JPEG, WebP, GIF, MP4, WebM or OGG file.');
  if (!file.size || file.size > AD_MEDIA_MAX_BYTES) throw new Error('Choose an image or video smaller than 10 MB.');
  const form = new FormData();
  form.append('file', file);
  return adCommerceRequest('/api/ads/media', form, options);
}
