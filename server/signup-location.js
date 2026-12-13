import { createHash } from 'node:crypto';
import { mapPlace } from './admin-map-geography.js';

export const locationId = subject => 'map-' + createHash('sha256').update(subject).digest('hex');

// Only accept a place from the public reference. Never spread client fields
// into a challenge, account profile or map record.
export function signupLocation(input) {
  if (input == null) return null;
  const invalid = () => Object.assign(new Error('Select a listed country and city, or clear the optional location.'), { status: 400 });
  if (typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => key !== 'country' && key !== 'city_id')) throw invalid();
  const { country, city_id = null } = input;
  if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country) ||
      (city_id !== null && (typeof city_id !== 'string' || !city_id || city_id.length > 64)) ||
      !mapPlace(country, city_id)) throw invalid();
  return { country, city_id };
}

// Called inside the successful registration transaction. The subject comes
// from the account the server just created/activated, never from a request.
export async function saveSignupLocation(conn, kind, accountId, input) {
  const place = signupLocation(input);
  if (!place) return false;
  if (!['user', 'Customer'].includes(kind) || typeof accountId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(accountId)) throw new Error('Invalid map subject');
  const subject = kind + ':' + accountId;
  const id = locationId(subject);
  const record = { id, subject, ...place, source: 'signup', version: 1, updated_at: new Date().toISOString() };
  try {
    await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)',
      ['AdminMapLocation', id, JSON.stringify(record)]);
    return true;
  } catch (error) {
    // An invited account may already have an administrator's choice, including
    // an explicit "unknown". Signup never replaces an existing map record.
    if (error.code === 'ER_DUP_ENTRY') return false;
    throw error;
  }
}
