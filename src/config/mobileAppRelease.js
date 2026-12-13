// Public package deep link: requires the Solana dApp Store app.
// Show availability only after the portal confirms this exact package is live.
// Never use the old CMD package or a private publisher-portal URL here.
export const mobileAppRelease = Object.freeze({
  packageName: 'io.opentill.mobile',
  versionName: '1.0.0',
  apkUrl: 'https://r2.solanaappstore.com/a/c6eb3f0706cd9a20785443c0232d182ed87134310c1cb3f40116eb1539e33f37.apk',
  checksumUrl: '/downloads/opentill-mobile-1.0.0.apk.sha256',
  storeListingUrl: 'solanadappstore://details?id=io.opentill.mobile',
  storeListingLive: false,
  storeListingStatus: 'unpublished',
});
