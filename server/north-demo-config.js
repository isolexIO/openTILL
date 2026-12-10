import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail } from './workflow-store.js';
import { validateDemoBinding } from './north-demo-policy.js';

const webRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
export async function readNorthDemoPrivateJson(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw fail(503, 'A private North sandbox configuration file is required');
  const resolved = await fs.realpath(file), relative = path.relative(webRoot, resolved);
  if (!relative || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
    throw fail(503, 'North sandbox configuration must remain outside the application directory');
  }
  const stat = await fs.stat(resolved);
  if (!stat.isFile() || stat.size > 32768 || (process.platform !== 'win32' && (stat.mode & 0o077))) {
    throw fail(503, 'North sandbox configuration requires an owner-only private file');
  }
  return JSON.parse(await fs.readFile(resolved, 'utf8'));
}

export async function loadNorthDemoConfig() {
  try {
    const c = validateDemoBinding(await readNorthDemoPrivateJson(process.env.NORTH_DEMO_CONFIG_FILE));
    const credentials = await readNorthDemoPrivateJson(c.credential_file);
    if (credentials.environment !== 'sandbox' || credentials.checkoutId !== c.checkout_id ||
        typeof credentials.privateKey !== 'string' || !credentials.privateKey || credentials.privateKey.length > 10000 ||
        /[\r\n]/.test(credentials.privateKey)) throw fail(503, 'North sandbox credential binding does not match');
    return { ...c, privateKey: credentials.privateKey };
  } catch {
    // Paths, provider responses and credentials must never appear in API errors.
    throw fail(503, 'North sandbox is not configured for this demo', 'NORTH_DEMO_NOT_CONFIGURED');
  }
}

export async function requestNorthDemoProvider(c, endpoint, { method = 'GET', body, token } = {}) {
  if (!['/api/sessions', '/api/sessions/status'].includes(endpoint)) throw fail(400, 'Unsupported sandbox operation');
  try {
    const response = await fetch('https://checkout.north.com' + endpoint, {
      method, redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + c.privateKey, 'Content-Type': 'application/json',
        'User-Agent': 'openTILL Embedded Checkout Sandbox Demo', ...(token ? { SessionToken: token, checkoutId: c.checkout_id } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    if (!response.ok) throw Error('Provider response');
    return await response.json();
  } catch { throw fail(503, 'North sandbox did not return a verified response; check the existing attempt before retrying', 'NORTH_DEMO_RESPONSE_UNCERTAIN'); }
}
