import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mobileAppRelease as release, storeTarget } from '../../src/config/mobileAppRelease.js';

test('browser, Android handoff and checksum reference the same versioned APK', () => {
  const path = `/downloads/opentill-mobile-${release.versionName}.apk`;
  assert.equal(release.apkUrl, 'https://main.opentill.io' + path);
  assert.equal(release.externalApkUrl, 'https://node1.opentill.io' + path);
  assert.equal(release.checksumUrl, release.apkUrl + '.sha256');
  assert.equal(release.storeListingUrl, 'solanadappstore://details?id=' + release.packageName);
});

test('published store build, browser handoff and APK stay distinct', () => {
  assert.equal(release.storeListingLive,true);
  assert.equal(release.storeListingStatus,'published');
  assert.equal(release.packageName,'io.opentill.mobile');
  assert.equal(storeTarget(false,'Mozilla/5.0 (Linux; Android 15)'), 'solanadappstore://details?id=io.opentill.mobile');
  assert.equal(storeTarget(true,'Android Solana Mobile Web Shell'), 'https://node1.opentill.io/home#solana-dapp-store');
  assert.equal(storeTarget(false,'Windows'), 'https://main.opentill.io/home#solana-dapp-store');
  const footer=readFileSync(new URL('../../src/components/layout/PublicFooter.jsx',import.meta.url),'utf8');
  assert.doesNotMatch(footer,/Not yet available|publish\.solanamobile/);
  assert.match(footer,/toDataURL\(mobileAppRelease\.storeShareUrl/);
  assert.match(footer,/mobileAppRelease\.storeListingUrl/);
});

test('both User Guide copies identify the current Android download', () => {
  const guide = dir => readFileSync(new URL('../../' + dir + '/opentill-user-guide.md', import.meta.url), 'utf8');
  assert.equal(guide('docs'), guide('public'));
  assert.ok(guide('docs').includes('Version **' + release.versionName + '**'));
  assert.ok(guide('docs').includes('Store version **' + release.storeVersion + '**'));
});
