import { fail } from './workflow-store.js';
import { validateDemoBinding } from './north-demo-policy.js';

const plain = v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const unavailable = () => fail(503, 'North sandbox mode could not be verified; the test checkout was not opened', 'NORTH_DEMO_MODE_UNVERIFIED');

// North's hosted form returns Svelte's flattened references. Resolve only the
// three required scalars under the one root checkoutConfig; never evaluate code
// or search arbitrary rendered HTML/metadata for a matching sandbox string.
export function verifyNorthDemoFormData(payload, config) {
  if (!plain(payload) || payload.type !== 'data' || !Array.isArray(payload.nodes) || payload.nodes.length > 20) throw unavailable();
  const candidates = payload.nodes.filter(node => node?.type === 'data' && Array.isArray(node.data) &&
    plain(node.data[0]) && Object.hasOwn(node.data[0], 'checkoutConfig'));
  if (candidates.length !== 1) throw unavailable();
  const values = candidates[0].data;
  if (!values.length || values.length > 10000) throw unavailable();
  const ref = index => {
    if (!Number.isSafeInteger(index) || index < 0 || index >= values.length) throw unavailable();
    return values[index];
  };
  const checkout = ref(values[0].checkoutConfig);
  if (!plain(checkout) || !['isSandbox', 'isDesigner', 'checkoutId'].every(key => Object.hasOwn(checkout, key)) ||
      ref(checkout.isSandbox) !== true || ref(checkout.isDesigner) !== false || ref(checkout.checkoutId) !== config.checkout_id) {
    throw unavailable();
  }
  // isProduction is North's hosted deployment mode, NOT its sandbox flag:
  // North's real sandbox response has both isProduction:true and isSandbox:true.
  return { sandbox: true, checkout_id: config.checkout_id };
}

async function boundedJson(response) {
  if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('application/json')) throw unavailable();
  const declared = Number(response.headers.get('content-length') || 0), limit = 1024 * 1024;
  if (declared > limit || !response.body?.getReader) throw unavailable();
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) { await reader.cancel(); throw unavailable(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function verifyNorthDemoSandbox(config, sessionData, { transport = fetch } = {}) {
  validateDemoBinding(config);
  // Readiness means this authorized demo can request a test session. Nothing is
  // exposed to a browser until the resulting token passes authoritative proof.
  if (!sessionData) return { configured: true, sandbox_verified: false };
  if (typeof sessionData.token !== 'string' || !sessionData.token || sessionData.token.length > 20000 ||
      sessionData.session?.checkoutId !== config.checkout_id || sessionData.session?.profileId !== config.profile_id ||
      typeof sessionData.session?.id !== 'string' || !sessionData.session.id) throw unavailable();
  try {
    const url = new URL('https://checkout.north.com/form/__data.json');
    url.searchParams.set('token', sessionData.token);
    const response = await transport(url.toString(), { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache, no-store', 'User-Agent': 'openTILL Embedded Checkout Sandbox Demo' } });
    return verifyNorthDemoFormData(await boundedJson(response), config);
  } catch { throw unavailable(); }
}
