const preferences = new Set(['pos_settings', 'favorite_product_ids']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = message => { throw Object.assign(new Error(message), { status: 400 }); };

// Identity, tenant membership, wallet linkage, permissions and payout settings
// are changed only by their dedicated server workflows.
export function profileUpdates(body) {
  if (!object(body)) invalid('Profile update object required');
  const allowed = new Set(['name', 'full_name', 'profile', ...preferences]);
  if (Object.keys(body).some(key => !allowed.has(key))) invalid('Unsupported profile field');
  if (Object.hasOwn(body, 'profile') && !object(body.profile)) invalid('Profile object required');
  const patch = { ...(body.profile || {}) };
  if (Object.keys(patch).some(key => !preferences.has(key))) invalid('Profile contains server-managed or unsupported fields');
  for (const key of preferences) {
    if (!Object.hasOwn(body, key)) continue;
    if (Object.hasOwn(patch, key)) invalid('Duplicate preference field');
    patch[key] = body[key];
  }
  if (Object.hasOwn(patch, 'pos_settings') && !object(patch.pos_settings)) invalid('POS settings object required');
  if (Object.hasOwn(patch, 'favorite_product_ids') && (
    !Array.isArray(patch.favorite_product_ids) || patch.favorite_product_ids.length > 1000 ||
    patch.favorite_product_ids.some(id => typeof id !== 'string' || !id || id.length > 100)
  )) invalid('Invalid favorite product IDs');
  if (Buffer.byteLength(JSON.stringify(patch)) > 65536) invalid('Profile preferences too large');
  let name;
  if (Object.hasOwn(body, 'name') || Object.hasOwn(body, 'full_name')) {
    name = body.name ?? body.full_name;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 160) invalid('Name must contain 1 to 160 characters');
    name = name.trim();
  }
  return { name, patch };
}

export function mergeProfile(current, patch) {
  let parsed = current;
  if (typeof current === 'string') parsed = JSON.parse(current);
  if (parsed != null && !object(parsed)) throw new Error('Invalid stored user profile');
  return { ...(parsed || {}), ...patch };
}
