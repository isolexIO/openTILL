# Workflow migration status

> Historical migration notes from October 31, 2026. Counts, availability and
> outstanding work below are archival, not the current platform status. Use
> the public User Guide and current source/tests for present behavior. Generated
> audit reports are intentionally excluded from this public source snapshot.

Updated 2026-10-31 from the current frontend and mounted server routes.

## Wallet login continuation

The public wallet login now uses `/api/wallet/challenge` and `/api/wallet/verify`, shared with SolanaSignIn, rather than the legacy `authenticateWallet` function. Successful login stores the platform token and clears stale PIN credentials. Unlinked wallets must sign in by email and link a wallet first. Browser and authenticated staging acceptance remain outstanding; this is source-level migration progress.

## Emailed sign-in continuation

Added `completeMagicLogin` and connected the emailed sign-in page to it. The endpoint validates the stored token hash, account, exact expiry and prior use under row locks, audits completion, and commits one-use consumption before returning a session. The password login handler remains separate. `completePasswordReset` is still pending: this change restores the existing emailed sign-in flow and does not implement password replacement. SMTP/browser and real MySQL staging acceptance remain outstanding.

## Current frontend backlog

The static audit finds **112 frontend workflows**, with **33 matching route declarations** and **79 without a matching endpoint**. Route declaration does not establish functional completion, authorization correctness, provider readiness, or production acceptance. Conditional mounts are included regardless of environment. Dynamic calls and caller/handler HTTP method compatibility need manual review.

The previous count of twelve ported workflows was stale. Current modules include additional employee, PIN, dealer, builder, merchant, device, and display routes. See [the generated audit](../migration-audit/report.md) and [JSON route evidence](../migration-audit/report.json) for callers, backend files, HTTP methods, and source lines.

Reproduce without starting the server or connecting to MySQL:

```sh
node migration-audit/audit.mjs
node --test migration-audit/routes.test.mjs
```

Missing frontend endpoints:

- `activateMerchant`
- `assignEntitySubdomain`
- `broadcastSolanaTx`
- `calculateDealerPayouts`
- `cancelDealerPayout`
- `checkStripeConnectStatus`
- `claimDUCRewards`
- `clearDemoMenu`
- `completeMobileOrder`
- `completePasswordReset`
- `confirmInvoicePayment`
- `confirmReaderDeposit`
- `confirmSNSSubdomain`
- `confirmWalletCheckout`
- `connectGoogleAccount`
- `convertUSDToCrypto`
- `createAmbassadorStripeConnect`
- `createBuilderStripeConnect`
- `createInvoiceCheckoutSession`
- `createMerchantAccount`
- `createMerchantStripeConnect`
- `createMobileOrder`
- `createMobileStripeCheckout`
- `createReservation`
- `createSolanaPayTransaction`
- `createStripeIdentitySession`
- `createTerminalConnectionToken`
- `createWalletCheckoutSession`
- `customerAuth`
- `deleteMerchant`
- `findSolanaPayTransaction`
- `generateBuilderMarketing`
- `generateCampaignSuggestions`
- `generateMarketingContent`
- `generateMarketingCopy`
- `generatePerformanceRecommendations`
- `generateSolanaPayQR`
- `generateSubscriptionInvoice`
- `generateWebsiteAsset`
- `generateWebsiteHTML`
- `getDucBalance`
- `getMerchantAIInsights`
- `getPublicReceipt`
- `getStripeDashboardLink`
- `getTokenAccounts`
- `initStripeConnect`
- `linkWalletToUser`
- `manageCustomerPortal`
- `manageLead`
- `manageStationMobile`
- `mintChipNFT`
- `posGateway`
- `prepareSolanaSend`
- `previewDealerPayout`
- `processEBTPayment`
- `refreshStripeConnectOnboarding`
- `registerAmbassadorSNSSubdomain`
- `registerStripeReader`
- `repairMerchantConnection`
- `resetAdminPin`
- `resolveMobileStation`
- `schedulePayouts`
- `sendAmbassadorBonusDUC`
- `sendAmbassadorInvite`
- `sendEmail`
- `sendReceiptSMS`
- `setup2FA`
- `setupDemoMenu`
- `setupReaderDeposit`
- `setupStripeTerminal`
- `setUserTempPassword`
- `stakeDUC`
- `swapDUCViaJupiter`
- `triggerManualPayout`
- `unlinkWalletFromUser`
- `verifyCustomDomain`
- `verifyEntityIdentity`
- `verifyNFTOwnership`

## Historical legacy inventory

The list below preserves the original 142-entrypoint migration inventory for workflows that may have no current frontend caller. It is historical, not a current missing-route list: some entries now have handlers. Consult the generated audit for current frontend coverage. Unported POST function calls reaching the generic fallback return HTTP 501 with `FUNCTION_MIGRATION_REQUIRED` after authentication; unsupported GET calls are not covered by that fallback.

### Original pending inventory

- `activateMerchant`
- `assignEntitySubdomain`
- `authenticateMobile`
- `authenticatePinUser`
- `authenticateWallet`
- `broadcastSolanaTx`
- `calculateBuilderCommissions`
- `calculateCCRewards`
- `calculateDealerCommissions`
- `calculateDealerPayouts`
- `calculateMonthlyRewards`
- `cancelDealerPayout`
- `checkChatAvailability`
- `checkCustomDomainStatus`
- `checkStripeConnectStatus`
- `claimDUCRewards`
- `clearDemoMenu`
- `completeMobileOrder`
- `completePasswordReset`
- `completeWalletOnboarding`
- `confirmInvoicePayment`
- `confirmReaderDeposit`
- `confirmSNSSubdomain`
- `confirmWalletCheckout`
- `connectGoogleAccount`
- `convertUSDToCrypto`
- `createAmbassadorStripeConnect`
- `createAuditLog`
- `createBuilderProfile`
- `createBuilderStripeConnect`
- `createChainLink`
- `createDealerAccount`
- `createDealerAdminUser`
- `createInvoiceCheckoutSession`
- `createMerchantAccount`
- `createMerchantStripeConnect`
- `createMobileOrder`
- `createMobileStripeCheckout`
- `createReservation`
- `createSolanaPayTransaction`
- `createStripeConnectAccount`
- `createStripeIdentitySession`
- `createTerminalConnectionToken`
- `createWalletCheckoutSession`
- `customerAuth`
- `dealerAuth`
- `deleteMerchant`
- `disconnectDeviceSession`
- `findSolanaPayTransaction`
- `forceDisconnectSession`
- `generateBuilderMarketing`
- `generateCampaignSuggestions`
- `generateMarketingContent`
- `generateMarketingCopy`
- `generateMerchantSubdomain`
- `generatePerformanceRecommendations`
- `generateReceipt`
- `generateSolanaPayQR`
- `generateSubscriptionInvoice`
- `generateWebsiteAsset`
- `generateWebsiteHTML`
- `getCustomerPortalData`
- `getDealerData`
- `getDucBalance`
- `getMerchantAIInsights`
- `getPublicReceipt`
- `getStripeDashboardLink`
- `getTokenAccounts`
- `initStripeConnect`
- `issueDUCToCustomer`
- `linkWalletToUser`
- `manageCustomerPortal`
- `manageEmployee`
- `manageLead`
- `manageMerchantAdmin`
- `manageStationMobile`
- `mintChipNFT`
- `notifyPendingMerchant`
- `posGateway`
- `prepareSolanaSend`
- `previewDealerPayout`
- `printerService`
- `processBuilderPayouts`
- `processCardPayment`
- `processCustomerReferralConversion`
- `processDealerPayout`
- `processEBTPayment`
- `processMerchantRewardPayouts`
- `processOrderReward`
- `processReaderDepositFee`
- `processReferralReward`
- `reconcileSurchargeSettlements`
- `refreshStripeConnectOnboarding`
- `registerAmbassadorSNSSubdomain`
- `registerDeviceSession`
- `registerStripeReader`
- `repairMerchantConnection`
- `resetAdminPin`
- `resetUserPassword`
- `resolveMobileStation`
- `schedulePayouts`
- `sendAmbassadorBonusDUC`
- `sendAmbassadorInvite`
- `sendEmail`
- `sendPayoutNotification`
- `sendReceiptSMS`
- `setUserRoleToRootAdmin`
- `setUserTempPassword`
- `setup2FA`
- `setupCustomDomain`
- `setupDemoMenu`
- `setupReaderDeposit`
- `setupStripeTerminal`
- `solanaPay`
- `stakeDUC`
- `stripePayoutWebhook`
- `swapDUCViaJupiter`
- `toggleMerchantDemo`
- `triggerManualPayout`
- `triggerManualPayoutNotification`
- `unlinkWalletFromUser`
- `updateBuilderProfile`
- `updateDeviceHeartbeat`
- `updateDisplayOrder`
- `updateMerchantStatus`
- `updateVaultSettings`
- `verifyCustomDomain`
- `verifyEntityIdentity`
- `verifyNFTOwnership`

## Chip submissions

`submitChip` now uses an authenticated, transactional route with builder ownership validation, listing validation, retry deduplication, and an audit record. It creates Submitted records for the existing builder and administrator review dashboards. It does not publish catalog entries or deploy integrations.
