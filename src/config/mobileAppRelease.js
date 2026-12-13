// Public package deep link: requires the Solana dApp Store app.
// Show availability only after the portal confirms this exact package is live.
// Never use the old CMD package or a private publisher-portal URL here.
const versionName = '1.0.0.4';
const apkPath = `/downloads/opentill-mobile-${versionName}.apk`;
export const mobileAppRelease = Object.freeze({
  packageName: 'io.opentill.mobile',
  versionName,
  apkUrl: `https://main.opentill.io${apkPath}`,
  // An off-origin link opens Android's browser instead of the in-app document exporter.
  externalApkUrl: `https://node1.opentill.io${apkPath}`,
  checksumUrl: `https://main.opentill.io${apkPath}.sha256`,
  storeListingUrl: 'solanadappstore://details?id=io.opentill.mobile',
  storeListingLive: false,
  storeListingStatus: 'unpublished',
});
