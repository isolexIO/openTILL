// Store publication and direct APK releases have independent version numbers.
const packageName = 'io.opentill.mobile';
const storePath = '/home#solana-dapp-store';
const versionName = '1.0.0.6';
const apkPath = `/downloads/opentill-mobile-${versionName}.apk`;
export const mobileAppRelease = Object.freeze({
  packageName,
  versionName,
  apkUrl: `https://main.opentill.io${apkPath}`,
  // An off-origin link opens Android's browser instead of the in-app document exporter.
  externalApkUrl: `https://node1.opentill.io${apkPath}`,
  checksumUrl: `https://main.opentill.io${apkPath}.sha256`,
  storeListingUrl: `solanadappstore://details?id=${packageName}`,
  storeListingLive: true,
  storeListingStatus: 'published',
  storeVersion: '1.0.0.5',
  storeShareUrl: `https://main.opentill.io${storePath}`,
  externalStoreUrl: `https://node1.opentill.io${storePath}`,
});

export function storeTarget(nativeShell, userAgent = globalThis.navigator?.userAgent || '') {
  if (nativeShell) return mobileAppRelease.externalStoreUrl;
  return /\bAndroid\b/i.test(userAgent) ? mobileAppRelease.storeListingUrl : mobileAppRelease.storeShareUrl;
}
