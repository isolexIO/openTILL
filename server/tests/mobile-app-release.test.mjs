import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mobileAppRelease as release } from '../../src/config/mobileAppRelease.js';

test('browser, Android handoff and checksum reference the same versioned APK', () => {
  const path = `/downloads/opentill-mobile-${release.versionName}.apk`;
  assert.equal(release.apkUrl, 'https://main.opentill.io' + path);
  assert.equal(release.externalApkUrl, 'https://node1.opentill.io' + path);
  assert.equal(release.checksumUrl, release.apkUrl + '.sha256');
  assert.equal(release.storeListingUrl, 'solanadappstore://details?id=' + release.packageName);
});

test('both User Guide copies identify the current Android download', () => {
  const guide = dir => readFileSync(new URL('../../' + dir + '/opentill-user-guide.md', import.meta.url), 'utf8');
  assert.equal(guide('docs'), guide('public'));
  assert.ok(guide('docs').includes('Version **' + release.versionName + '**'));
});
