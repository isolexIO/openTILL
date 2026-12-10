import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const policies = [...html.matchAll(/<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]+)"[^>]*>/gi)];

test('document CSP permits exact North scripts, hosted checkout and fingerprint worker', () => {
  assert.equal(policies.length, 1, 'Every enforced document policy must allow the integration');
  const directives = new Map(policies[0][1].split(';').filter(part => part.trim()).map(part => {
    const [name, ...sources] = part.trim().split(/\s+/); return [name, sources];
  }));
  for (const [directive, resources, expectedNorth] of [
    ['script-src', ['https://checkout.north.com/checkout.js', 'https://metrics.north.com/v4/'], ['https://checkout.north.com', 'https://metrics.north.com']],
    ['frame-src', ['https://checkout.north.com/form'], ['https://checkout.north.com']],
  ]) {
    const sources = directives.get(directive);
    for (const resource of resources) assert.ok(sources?.includes(new URL(resource).origin), `${directive} must permit North's hosted resource`);
    assert.deepEqual(sources.filter(source => source.includes('north.com')), expectedNorth);
    for (const broad of ['*', 'https:', 'http:', "'unsafe-eval'", 'https://*.north.com', 'https://*.checkout.north.com', 'https://*.metrics.north.com']) assert.ok(!sources.includes(broad), `${directive} must not broaden access to ${broad}`);
  }
  assert.deepEqual(directives.get('default-src'), ["'self'"]);
  assert.deepEqual(directives.get('worker-src'), ["'self'", 'blob:'], 'North fingerprint workers need local/blob creation, not arbitrary remote worker origins');
});
