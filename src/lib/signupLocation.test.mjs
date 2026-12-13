import test from 'node:test';
import assert from 'node:assert/strict';
import { mapCities, mapPlace } from '../../server/admin-map-geography.js';
import { findSignupCities, nearbySignupPlace, locateSignupPlace, loadSignupPlaces } from './signupLocation.js';

const fix = { latitude: 41.6528, longitude: -83.5379, accuracy: 400, altitude: 12, speed: 15 };
const ohio = { country: 'US', city_id: 'ne-1159147451' };

test('a real place resolves to a compatible map ID without exposing coordinates', () => {
  const selection = nearbySignupPlace(mapCities, fix);
  assert.deepEqual(selection, ohio);
  assert.equal(mapPlace(selection.country, selection.city_id).city, 'Toledo');
});

test('poor fixes, invalid coordinates and places outside the city coverage radius stay unknown', () => {
  for (const coords of [null, {}, { ...fix, accuracy: 26000 }, { ...fix, accuracy: -1 },
    { ...fix, latitude: NaN }, { ...fix, latitude: 91 }, { ...fix, longitude: -181 },
    { ...fix, latitude: 0, longitude: 0 }]) {
    assert.equal(nearbySignupPlace(mapCities, coords), null);
  }
  const city = { id: 'test', country: 'US', latitude: 0, longitude: 0 };
  assert.equal(nearbySignupPlace([city], { latitude: 0.32, longitude: 0, accuracy: 10 }), null);
  assert.equal(nearbySignupPlace([city], { latitude: 0.31, longitude: 0, accuracy: 10 }).city_id, 'test');
});

test('the closest reference point wins even across the date line', () => {
  const cities = [{ id: 'a', country: 'FJ', latitude: -16, longitude: 179.7 },
    { id: 'b', country: 'FJ', latitude: -16, longitude: -179.98 }];
  assert.deepEqual(nearbySignupPlace(cities, { latitude: -16, longitude: 179.98, accuracy: 100 }), { country: 'FJ', city_id: 'b' });
});

test('manual results match accented names, stay in the chosen country and have a bounded size', () => {
  assert.equal(findSignupCities(mapCities, 'BR', '  SAO PAULO  ')[0].name, 'São Paulo');
  assert.deepEqual(findSignupCities(mapCities, 'US', 'toledo').map(city => city.id), [ohio.city_id]);
  assert.deepEqual(findSignupCities(mapCities, 'ES', 'TOLEDO').map(city => city.country), ['ES']);
  assert.deepEqual(findSignupCities(mapCities, 'US', ' '), []);
  assert.equal(findSignupCities(mapCities, 'US', 'a').length, 12);
});

test('the device path requests one low accuracy fix and allows manual fallback on denial or unsupported devices', async () => {
  const directory = Promise.resolve({ cities: mapCities });
  const calls = [];
  const device = { getCurrentPosition(success, _failure, options) { calls.push(options); success({ coords: fix }); } };
  assert.deepEqual(await locateSignupPlace(device, directory), ohio);
  assert.deepEqual(calls, [{ enableHighAccuracy: false, maximumAge: 0, timeout: 10000 }]);
  assert.equal(await locateSignupPlace(undefined, directory), null);
  assert.equal(await locateSignupPlace({ getCurrentPosition(_success, failure) { failure({ code: 1 }); } }, directory), null);
});

test('only a static public reference is fetched, a failed fetch can retry and a success is reused', async t => {
  const requests = [];
  const data = { countries: [{ code: 'US', name: 'United States' }], cities: mapCities };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options });
    return { ok: requests.length > 1, json: async () => data };
  });
  await assert.rejects(loadSignupPlaces(), /unavailable/);
  assert.equal(await loadSignupPlaces(), data);
  assert.equal(await loadSignupPlaces(), data);
  const url = new URL('../../server/data/admin-map-geography.json', import.meta.url);
  assert.deepEqual(requests, Array(2).fill({ url, options: { credentials: 'omit' } }));
});
