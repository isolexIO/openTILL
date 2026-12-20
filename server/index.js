import stripePOSPINRoutes from './stripe-pos-pin-routes.js';
import stripeMerchantRoutes,{createStripeMerchantWebhook} from './stripe-merchant-routes.js';
import {publicEntityRecord} from './employee-public.js';
import {initializeStripeMerchantPayments} from './stripe-merchant-payments.js';
import {createPublicSeoMiddleware,createPublicSeoReaders,createPublicSeoDataRouter} from './public-seo.js';
import {paymentGatewaySettingsGuard,assertMerchantGatewaySettingsChange} from './payment-gateway-settings.js';
import {assertDedicatedCurrencyChange} from './merchant-currency-guard.js';
import ambassadorNetworkRoutes from './ambassador-network-routes.js';
import {initializeAmbassadorNetwork,buildNetworkBatch} from './ambassador-network.js';
import referralAutopayRoutes,{initializeReferralAutopay,processReferralAutopay} from './referral-autopay.js';
import paymentAvailabilityRoutes from './payment-availability-routes.js';
import adminInsightsRoutes from './admin-insights-routes.js';
import adminPlatformMapRoutes from './admin-platform-map-routes.js';
import ambassadorTrainingRoutes from './ambassador-training-routes.js';
import ambassadorBrandingRoutes from './ambassador-branding-routes.js';
import ducMarketRoutes from './duc-market-routes.js';
import cardProcessingRoutes from './card-processing-routes.js';
import cardPointeRoutes from './cardpointe-routes.js';
import {initializeCardPointe} from './cardpointe-store.js';
import {initializeCardGateways} from './card-gateways.js';
import {initializeCardProcessing} from './card-processing.js';
import {startDUCPriceRefresh} from './duc-market-price.js';
import ducOnrampRoutes from './duc-onramp-routes.js';
import moonPayRampRoutes from './moonpay-ramps-routes.js';
import walletAdRoutes from './wallet-ad-routes.js';
import walletTokenCatalogRoutes from './wallet-token-catalog.js';
import {assertAdvertisementWrite} from './wallet-advertisements.js';
import {normalizeManualAdvertisement} from './ad-admin-policy.js';
import adMediaRoutes from './ad-media-routes.js';
import adCommerceRoutes from './ad-commerce-routes.js';
import {ensureAdCommerceSchema,startAdReconciliation} from './ad-commerce.js';
import {validateChipUSDPrices} from './duc-pricing-migration.js';
import paypalConfigRoutes from './paypal-config-routes.js';
import paypalRoutes from './paypal-routes.js';
import paypalReaderRoutes from './paypal-reader-routes.js';
import publicFiles,{resumeSharing,stopSharing} from './public-ipfs.js';
import {validateAdMedia} from './ad-media.js';
import securityMonitorRoutes from './security-monitor-routes.js';
import {initializeSecurityMonitor,createSecurityMonitorWorker,securityEventBuffer} from './security-monitor.js';
import {safeHttpLogLine,safeOperationalError} from './security-logging.js';
import {initializePayPalReaderSetup} from './paypal-reader-setup.js';
import {initializePayPalConfig} from './paypal-config.js';
import {initializePayPalPayments,startPayPalReconciliation} from './paypal-payments.js';
import moonPayCommerceRoutes,{commerceWebhook} from './moonpay-commerce-routes.js';
import {createSiteCardHook} from './site-card.js';
import {createSiteHook} from './site-commerce-hook.js';
import {securityRouteFamily} from './security-monitor-core.js';
import {initializeMoonPayCommerce,startMoonPayCommerceReconciliation} from './moonpay-commerce-payments.js';
import {initializePaymentAvailability} from './payment-availability.js';
import {ownMerchantRead,assertIncludedChipAdmin} from '../shared/chip-policy.js';
import chipPurchaseRoutes,{startChipReconciliation} from './chip-purchase-routes.js';
import chipAppRoutes from './chip-app-routes.js';
import chipPackageRoutes, {chipPackageAssets} from './chip-package-routes.js';
import chipDeploymentRoutes from './chip-deployment-routes.js';
import {startChipDeploymentWorker} from './chip-deployment-service.js';
import chipWizardRoutes from './chip-wizard-routes.js';
import {startChipWizardWorker} from './chip-wizard-service.js';
import socialSchedulerRoutes from './social-scheduler-routes.js';
import {startSocialSchedulerWorker} from './social-scheduler-service.js';
import {assertChipAppCatalogWrite} from './chip-app-catalog-guard.js';
import merchantSetupRoutes from './merchant-setup-routes.js';
import publicCatalog from './public-catalog.js';
import flockRoutes,{agentRoutes,currentAccount,hostedMerchantCard,startFlock} from './flock-routes.js';
import {initializeFlock} from './flock-store.js';
import {mainAuthentication, merchantRouting} from './flock-entry.js';
import {initializeFlockPayments} from './flock-payouts.js';
import {initializeFlockInvitations} from './flock-invitations.js';
import uiTranslationRoutes from './ui-translation-routes.js';
import featurePagesRoutes,{initializeFeaturePages,getPublicFeaturePages} from './feature-pages-routes.js';
import taxRoutes,{initializeTaxForms} from './tax-routes.js';
import smpfSupportedAssets from './smpf-supported-assets.js';
import ambassadorUSDCRoutes,{initializeAmbassadorUSDC} from './ambassador-usdc-routes.js';
import snsRoutes,{initializeSNS,startSNSReconciliation} from './sns-routes.js';
import walletCollectiblesRoutes,{initializeWalletCollectibles} from './wallet-collectibles-routes.js';
import appSubmitRoutes,{initializeAppSubmit} from './ambassador-appsubmit.js';
import {startAppSubmitAssignmentWorker,saveAmbassadorWithAppSubmitApproval,deleteAmbassadorWithAppSubmitApproval} from './appsubmit-pool.js';
import forumRoutes,{initializeForum} from './forum-routes.js';
import ambassadorStripeRoutes,{initializeAmbassadorStripe} from './ambassador-stripe-routes.js';
import marketingRoutes from './marketing-routes.js';
import {startDailyIntent} from './daily-intent.js';
import {initializeReferralAttribution} from './signup-attribution.js';
import {publicAmbassadorReferral} from './public-ambassador-referral.js';
import miningRoutes,{initializeMining} from './ambassador-mining.js';
import verticalRoutes,{initializeVerticals,pizzaOrderValidation} from './vertical-routes.js';
import {stripeRetirement} from "./stripe-retirement.js";
import ducPlatformPayoutRoutes,{initializeDUCPlatformPayouts} from "./duc-platform-payout-routes.js";
import northSubagentRoutes,{initializeNorthSubagents} from './north-subagent-routes.js';
import publicSupportPlansRoutes from './public-support-plans.js';
import ducSubscriptionRoutes from './duc-subscription-routes.js';
import {northSessionMiddleware} from './north-session-policy.js';
import northChannelRoutes from './north-channel-routes.js';
import northInvoiceRoutes from './north-invoice-routes.js';
import {initializeNorthChannels} from './north-channel-store.js';
import {startNorthRecurring} from './north-recurring-worker.js';
import northManagementRoutes from './north-management-routes.js';
import northBoardingRoutes from './north-boarding-routes.js';
import {initializeNorthBoarding} from './north-boarding-store.js';
import {startNorthBoardingWorker} from './north-boarding-service.js';
import northPaymentRoutes from './north-payment-routes.js';
import northReversalRoutes from './north-reversal-routes.js';
import {initializeNorthReversals} from './north-reversals.js';
import {initializeNorthPayments} from './north-payments.js';
import northDemoRoutes from './north-demo-routes.js';
import demoIntegrationRoutes from './demo-integration-routes.js';
import { initializeDemoIntegrationLab } from './demo-integration-service.js';
import {initializeNorthDemoPayments} from './north-demo-payments.js';
import {initializeNorthHostedReconciliation,startNorthHostedReconciliation} from './north-hosted-reconciliation.js';
import signupBonusRoutes, { initializeSignupBonuses, publicBonusOffers, processSignupBonuses } from './signup-bonus-routes.js';
import { createAdminCustomersRouter } from './admin-customers.js';
import { publicCommunityCounts } from './public-community-counts.js';
import { createCustomerAuthRouter, initializeCustomerAuth } from './customer-auth-routes.js';
import { seedBrochure } from './brochure-content.js';
import operationalWorkflows from './operational-workflows.js';
import solanaReadWorkflows from './solana-read-workflows.js';
import communicationWorkflows from './communication-workflows.js';
import invoiceWorkflows from './invoice-workflows.js';
import walletLinkWorkflows from './wallet-link-workflows.js';
import merchantAccountWorkflows from './merchant-account-workflows.js';
import domainWorkflows from './domain-workflows.js';
import mobileWorkflows from './mobile-workflows.js';
import solanaPayWorkflows,{solanaWalletRequests} from './solana-pay-workflows.js';
import checkoutWorkflows from './checkout-workflows.js';
import signupTermsRoutes from './signup-terms-routes.js';
import { profileUpdates, mergeProfile } from './profile-updates.js';
import displayOrderRoutes from './display-order-routes.js';
import devicePairingRoutes from './device-pairing-routes.js';
import deviceSessionRoutes from './device-session-routes.js';
import employeeManagementRoutes from './employee-management-routes.js';
import merchantAdminRoutes from './merchant-admin-routes.js';
import builderProfileRoutes from './builder-profile-routes.js';
import chipSubmissionRoutes from './chip-submission-routes.js';
import merchantStatusRoutes from './merchant-status-routes.js';
import merchantAmbassadorAssignmentRoutes from './merchant-ambassador-assignment-routes.js';
import demoMenuRoutes from './demo-menu-routes.js';
import { demoSessionMiddleware, isDemoSession } from './demo-session.js';
import merchantPaymentReportRoutes from './merchant-payment-report-routes.js';
import merchantPaymentInsightsRoutes from './merchant-payment-insights-routes.js';
import posPaymentStatusRoutes from './pos-payment-status-routes.js';
import ducDispenserRoutes, { initializeDucDispenser } from './duc-dispenser-routes.js';
import solanaVaultRoutes from './solana-vault-routes.js';
import chipsMarketplaceRoutes from './chips-marketplace-routes.js';
import chipFeatureRoutes from './chip-feature-routes.js';
import vaultSettingsRoutes from './vault-settings-routes.js';
import stakingProviderRoutes from './staking-provider-routes.js';
import {effectiveStakingRecord,stakingEntityWriteGuard} from './staking-retirement.js';
import posAuditRoutes from './pos-audit-routes.js';
import merchantPublicRegistration from './merchant-public-registration.js';
import walletAuthRoutes from './wallet-auth.js';
import { inviteWallet } from './wallet-invitations.js';
import dealerAuthRoutes from './dealer-auth.js';
import activationRoutes from './activation-routes.js';
import ambassadorProvisioning from './ambassador-provisioning.js';
import dotenv from 'dotenv';

dotenv.config({
  path: new URL('../.env', import.meta.url)
});
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import pool, { initializeDatabase } from './db.js';
import { optionalAuth, requireAuth, requireAdmin, signToken, signMerchantPreviewToken, publicUser } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
import {cardDataGuard, safePaymentParseErrors, marketingMetrics} from './payment-card-protection.js';
import {hasPaymentCardData, CARD_INPUT_MESSAGE} from '../shared/payment-card-policy.js';
const app = express();
app.use(securityEventBuffer.middleware);
// Reject repository/secret paths before the SPA fallback, including encoded paths.
app.use((req,res,next)=>{
  let path;
  try{path=decodeURIComponent(req.path).toLowerCase();}catch{return res.sendStatus(400);}
  if(securityRouteFamily(path)==='/sensitive-path')return res.status(404).end();
  next();
});
app.use(stripeRetirement);
app.use('/api/webhooks/stripe',createStripeMerchantWebhook());
const port = Number(process.env.PORT || 3006);
const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
app.disable('x-powered-by');
// The app listens only on loopback. Accept just the final hop added by the local Apache proxy.
app.set('trust proxy', (ip,hop)=>hop===0&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip));
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }));
// Opaque-sandboxed app assets are public, credential-free resources. Their
// dedicated CORS policy runs before the authenticated application's policy.
app.use(chipPackageAssets);
app.use(mainAuthentication);
app.use(solanaWalletRequests);
app.use(cors({ origin: (origin, cb) => {
  if (!origin || allowedOrigins.includes(origin) || origin === 'https://main.opentill.io') return cb(null, true);
  return cb(Object.assign(new Error('Origin not allowed by CORS'),{status:403}));
}, credentials: true }));
// Commerce verifies the exact signed bytes before parsing an event.
app.post('/api/webhooks/site-card',express.raw({type:'application/json',limit:'256kb',inflate:false}),createSiteCardHook());
app.post('/api/webhooks/moonpay-site',express.raw({type:'application/json',limit:'256kb',inflate:false}),createSiteHook());
app.post('/api/webhooks/moonpay-commerce',express.raw({type:'application/json',limit:'256kb'}),commerceWebhook);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(safePaymentParseErrors);
app.use(morgan(safeHttpLogLine));
// Authentication responses and tenant data must not be stored by shared caches.
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use('/api', cardDataGuard);
app.get('/opentill-site-metrics', marketingMetrics);
app.use(agentRoutes);
app.use('/api', optionalAuth);
app.use('/api',merchantRouting(pool));
app.use(paymentAvailabilityRoutes);
app.use(pizzaOrderValidation(pool));
app.use('/api', demoSessionMiddleware(pool));
// Dedicated sandbox authorization checks the full demo actor/session itself.
// This router cannot call the live payment, reward, inventory or payout paths.
app.use(northDemoRoutes);
app.use(demoIntegrationRoutes);
// Test targets are server-owned and only exposed by the scoped integration lab.
app.use('/api/entities/NorthDemoOnlineOrder', requireAuth, (_req, res) =>
  res.status(403).json({ error: 'Use the authorized demo integration workflow', code: 'DEMO_LAB_WORKFLOW_REQUIRED' }));
// Wallet proof is required for authentication and attendance; legacy handlers cannot bypass it.
app.use((req,res,next)=>{
 const blocked=new Set(['/api/auth/login','/api/auth/register','/api/auth/activate','/api/public/merchants/verify','/api/functions/emailPasswordLogin','/api/functions/completeMagicLogin','/api/functions/resetUserPassword','/api/functions/authenticatePinUser','/api/functions/googleAuth','/api/auth/google']);
 if(new Set([...blocked].map(p=>p.toLowerCase())).has(req.path.toLowerCase().replace(/\/+$/, ''))) return res.status(410).json({error:'Wallet authentication required. Open your wallet invitation or connect your linked wallet.'});
 next();
});

// OPENTILL_AI_IMAGE_ROUTES_V1
if (process.env.OPENTILL_BLOG_ENABLED === '1') {
  const { default: imageAdminRoutes } = await import('./blog-image-admin.js');
  app.use(imageAdminRoutes);
  app.use('/news-images', express.static(new URL('../public/news-images/', import.meta.url).pathname, { immutable: true, maxAge: '30d', fallthrough: true }));
}

// OPENTILL_OPTIONAL_BLOG_ROUTER_V1
// Blog is opt-in. Never initialize blog tables during startup.
if (process.env.OPENTILL_BLOG_ENABLED === '1') {
  try {
    const { default: blogRouter } = await import('./blog-routes.js');
    app.use(blogRouter);
    console.log('[blog] News & Insights API enabled');
  } catch (error) {
    console.error('[blog] API unavailable:', safeOperationalError(error));
  }
}
// A merchant session has a separate actor identity and merchant operating context.
// Only the explicitly reviewed generic merchant-entity endpoints may mutate.
// All dedicated payments, refunds, pairing, wallet and platform endpoints stay denied.
const merchantSessionWritableEntities = new Set([
  'Product','Department','ModifierGroup','MerchantInventory','Employee',
  'Station','RestaurantTable','Reservation','Customer','Recipe','StockAlert',
  'TimeEntry','Location','Feedback','Lead','LeadList','MarketingCampaign',
  'MarketingContent'
]);
app.use('/api',northSessionMiddleware(pool));
app.use('/api', async (req, res, next) => {
  if (!req.merchantPreview || req.northMerchantSessionAuthorized) return next();
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (req.method === 'POST' && /^\/entities\/[^/]+\/filter$/.test(req.path)) return next();
  if (req.method === 'POST' && req.path === '/admin/merchant-session/stop') return next();
  // These POST endpoints only read data. Keep their existing public-field and
  // merchant/pairing authorization checks in the handlers below.
  if (req.method === 'POST' && ['/functions/getPublicReceipt','/functions/getPublicMerchant', '/functions/getDisplayOrders','/functions/quotePizza','/functions/getForecourtStatus'].includes(req.path)) return next();
  // Batch 74A: dedicated, merchant-validated operational workflows only.
  const scopedOperations = new Set(['/functions/saveReceiptBranding','/functions/updateDisplayOrder', '/functions/createDevicePairing', '/functions/revokeDevicePairing', '/functions/registerDeviceSession', '/functions/updateDeviceHeartbeat', '/functions/disconnectDeviceSession']);
  if (req.merchantContext?.mode === 'full' && req.method === 'POST' && scopedOperations.has(req.path)) {
    try {
      await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.actor.id, 'merchant_session_operation_attempt', 'Merchant', req.merchantContext.merchant_id, req.ip, JSON.stringify({ session_id:req.merchantContext.session_id, method:req.method, path:req.path, merchant_id:req.merchantContext.merchant_id })]);
      res.once('finish', () => { pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.actor.id, 'merchant_session_operation_result', 'Merchant', req.merchantContext.merchant_id, req.ip, JSON.stringify({ session_id:req.merchantContext.session_id, path:req.path, status:res.statusCode })]).catch(e => console.error('Merchant operation audit failure:',safeOperationalError(e))); });
      return next();
    } catch (error) { return next(error); }
  }
  // Batch 74B: route draft order writes through a dedicated transactional handler.
  if (req.merchantContext?.mode === 'full' && /^\/entities\/Order(?:\/[^/]+)?$/.test(req.path) && ['POST','PATCH','DELETE'].includes(req.method)) return next();
  // Batch 74C: readiness is checked inside the transactional Order handler; no payment execution here.
  const match = req.path.match(/^\/entities\/([^/]+)(?:\/(?:bulk|update-many|[^/]+))?$/);
  if (req.merchantContext?.mode !== 'full' || !match || !merchantSessionWritableEntities.has(match[1])) {
    return res.status(403).json({ error: 'Merchant session: this operation requires a dedicated, audited authorization workflow.' });
  }
  try {
    // Preflight audit before dispatch, so an audit outage fails closed.
    await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [
      req.actor.id, 'merchant_session_write_attempt', match[1], req.merchantContext.merchant_id,
      req.ip, JSON.stringify({ session_id: req.merchantContext.session_id, method: req.method, path: req.path, merchant_id: req.merchantContext.merchant_id })
    ]);
    res.once('finish', () => {
      pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [
        req.actor.id, 'merchant_session_write_result', match[1], req.merchantContext.merchant_id,
        req.ip, JSON.stringify({ session_id: req.merchantContext.session_id, status: res.statusCode, method: req.method, path: req.path })
      ]).catch(error => console.error('Merchant audit completion failed:', safeOperationalError(error)));
    });
    next();
  } catch (error) { next(error); }
});

app.use('/api/functions', paymentGatewaySettingsGuard);
app.use('/api/signup-terms', signupTermsRoutes);
app.use('/api/wallet', walletAuthRoutes);
app.use(ducDispenserRoutes);
app.use(adMediaRoutes);
app.use(adCommerceRoutes);
app.use(adminInsightsRoutes);
app.use(adminPlatformMapRoutes);
app.use(merchantPublicRegistration);
app.use(merchantStatusRoutes);
app.use(merchantAmbassadorAssignmentRoutes);
app.use(demoMenuRoutes);
app.use(vaultSettingsRoutes);
app.use(stakingProviderRoutes);
app.use(posAuditRoutes);
app.use(builderProfileRoutes);
app.use(chipSubmissionRoutes);
app.use(merchantAdminRoutes);
app.use(createAdminCustomersRouter({ pool }));
app.use(signupBonusRoutes);
app.use(employeeManagementRoutes);
app.use(northInvoiceRoutes);
app.use(cardProcessingRoutes);
app.use(cardPointeRoutes);
app.use(northChannelRoutes);
app.use(publicSupportPlansRoutes);
app.use(forumRoutes);
app.use(appSubmitRoutes);
app.use(ambassadorUSDCRoutes);
app.use(ambassadorNetworkRoutes);
app.use(referralAutopayRoutes);
app.use(ambassadorStripeRoutes);
app.use(stripeMerchantRoutes);
app.use(stripePOSPINRoutes);
app.use(ducPlatformPayoutRoutes);
app.use(ducSubscriptionRoutes);
app.use(northPaymentRoutes);
app.use(northReversalRoutes);
app.use(mobileWorkflows);
app.use(deviceSessionRoutes);
app.use(devicePairingRoutes);
app.use(displayOrderRoutes);
app.use(createCustomerAuthRouter({ pool }));
app.use(miningRoutes);
app.use(operationalWorkflows);
app.use(marketingRoutes);
app.use(ambassadorTrainingRoutes);
app.use(ambassadorBrandingRoutes);
app.use(northSubagentRoutes);
app.use(northManagementRoutes);
app.use(northBoardingRoutes);
app.use(verticalRoutes);
app.use(chipPurchaseRoutes);
app.use(chipAppRoutes);
app.use(chipPackageRoutes);
app.use(chipDeploymentRoutes);
app.use(chipWizardRoutes);
app.use(socialSchedulerRoutes);
startChipReconciliation();
app.use(merchantSetupRoutes);
app.use(publicCatalog);
app.use(flockRoutes);
app.use(uiTranslationRoutes);
app.use(ducMarketRoutes);
app.use(ducOnrampRoutes);
app.use(moonPayRampRoutes);
app.use(walletAdRoutes);
app.use(walletTokenCatalogRoutes);
app.use(featurePagesRoutes);
app.use(taxRoutes);
app.use(smpfSupportedAssets);
app.use(solanaReadWorkflows);
app.use(communicationWorkflows);
app.use(invoiceWorkflows);
app.use(walletLinkWorkflows);
app.use(merchantAccountWorkflows);
app.use(domainWorkflows);
app.use(snsRoutes);
app.use(walletCollectiblesRoutes);
app.use(solanaPayWorkflows);
app.use(paypalConfigRoutes);
app.use(paypalRoutes);
app.use(paypalReaderRoutes);
app.use(securityMonitorRoutes);
app.use(publicFiles);
app.use(moonPayCommerceRoutes);
app.use(checkoutWorkflows);


// Per-process abuse throttling for authentication endpoints. Use an upstream WAF or shared
// limiter for multi-instance deployments; this is a defense-in-depth baseline, not distributed state.
const requestWindows = new Map();
function rateLimit({ windowMs = 15 * 60 * 1000, max = 100, key = req => req.ip } = {}) {
  return (req, res, next) => {
    const now = Date.now();
    const id = `${req.baseUrl}${req.path}:${key(req)}`;
    const recent = (requestWindows.get(id) || []).filter(timestamp => now - timestamp < windowMs);
    if (recent.length >= max) {
      res.set('Retry-After', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    recent.push(now);
    requestWindows.set(id, recent);
    if (requestWindows.size > 5000) {
      for (const [storedKey, timestamps] of requestWindows) {
        if (!timestamps.some(timestamp => now - timestamp < windowMs)) requestWindows.delete(storedKey);
      }
    }
    next();
  };
}
const authRateLimit = rateLimit({ max: 10, key: req => `${req.ip}:${String(req.body?.email || '').toLowerCase()}` });

const entityNames = new Set([
  'Advertisement','AffiliateProduct','Ambassador','AuditLog','BrochureSettings','Builder','BuilderPayout','BuilderSplashSettings','ChainLinkOrder','Chip','ChipMint','ChipSubmission','ChipSubscription','ComplianceRule','CustomDomain','Customer','CustomerMerchantLink','CustomerRedemption','DUCReward','DUCStake','DUCVaultSettings','DUCWalletSettings','DealerCommission','DealerLandingSettings','DealerPayout','DealerPayoutItem','DeliveryJob','Department','DeviceSession','DeviceShopOrder','DeviceShopProduct','Employee','Feedback','GeneratedWebsite','Invoice','LandingPageSettings','Lead','LeadList','Location','MarketingCampaign','MarketingContent','Merchant','MerchantInventory','MerchantNotification','MerchantReferral','MerchantSettings','ModifierGroup','MotherboardInstall','OnlineOrder','Order','PlatformSettings','Product','Recipe','Reservation','RestaurantTable','Reward','StaffEarning','Station','StockAlert','Subscription','SubscriptionPlan','SupportTicket','SurchargeSettlement','SystemLog','TimeEntry','User','WalletAdminAudit','WebsiteAnalytics','cLINKReward','cLINKVaultSettings','Query'
]);
const idFor = () => crypto.randomUUID();
const parseJson = (value) => {
  if (typeof value === 'string') { try { return JSON.parse(value); } catch { return {}; } }
  return value || {};
};
const safeEntity = (name) => {
  if (!entityNames.has(name)) { const err = new Error('Unknown entity'); err.status = 404; throw err; }
  return name;
};
const adminRoles = new Set(['super_admin', 'root_admin', 'admin']);
const adminOnlyEntities = new Set([
  'PlatformSettings', 'DUCVaultSettings', 'DUCWalletSettings', 'cLINKVaultSettings',
  'DealerPayout', 'DealerPayoutItem', 'BuilderPayout', 'DealerCommission', 'DUCReward',
  'Reward', 'StaffEarning', 'SurchargeSettlement', 'WalletAdminAudit', 'AuditLog',
  'SystemLog', 'User', 'Merchant', 'MerchantSettings', 'MerchantNotification',
]);
const publicReadEntities = new Set(['BrochureSettings', 'LandingPageSettings', 'BuilderSplashSettings']);
const actionRoleSets = {
  read: new Set(['merchant_admin','merchant_owner','merchant_manager','staff','employee']),
  write: new Set(['merchant_admin','merchant_owner','merchant_manager']),
};
function canManageEntity(user, entity, record = {}, action = 'read') {
  if (!user) return false;
  if (adminRoles.has(user.role)) return true;
  if (adminOnlyEntities.has(entity)) return false;
  const profile = parseJson(user.profile);
  if (action==='read' && user.role==='builder') {
    if(entity==='Builder') return String(record.user_id||'')===String(user.id);
    if(entity==='ChipSubmission') return !!profile.builder_id && String(record.builder_id||'')===String(profile.builder_id);
  }
  const merchantId = profile.merchant_id || profile.merchantId;
  const merchantScoped = new Set([
    'Product', 'Department', 'ModifierGroup', 'MerchantInventory', 'Employee', 'Station',
    'RestaurantTable', 'Reservation', 'Order', 'OnlineOrder', 'Invoice', 'Customer',
    'CustomerRedemption', 'DeliveryJob', 'Recipe', 'StockAlert', 'TimeEntry', 'DeviceSession',
    'Location', 'Subscription', 'GeneratedWebsite', 'WebsiteAnalytics', 'Lead', 'LeadList',
    'MarketingCampaign', 'MarketingContent', 'Feedback', 'SupportTicket', 'CustomDomain',
  ]);
  if (!merchantScoped.has(entity)) return false;
  if (!merchantId || !record.merchant_id || String(record.merchant_id) !== String(merchantId)) return false;
  const roles = actionRoleSets[action] || actionRoleSets.read;
  return roles.has(user.role);
}
function entityReadAuth(req, res, next) {
  if (publicReadEntities.has(req.params.entity)) return next();
  return requireAuth(req, res, next);
}
const protectedWorkflowEntities = new Set([
  'ChipSubmission',
  'Order','OnlineOrder','Invoice','Subscription','CustomerRedemption',
  'DUCReward','DUCStake','ChipMint','ChipSubscription','MotherboardInstall','DealerPayout',
  'DealerPayoutItem','BuilderPayout','DealerCommission','SurchargeSettlement',
  'WalletAdminAudit','AuditLog','SystemLog','User','DeviceSession','TimeEntry','Employee',
  'PayPalPOSAccess','PayPalOnlineAccess','MoonPayCommercePOSAccess','MoonPayCommerceOnlineAccess',
  'SolanaPaymentReceipt','SolanaPaymentRequest','SolanaOnlineAccess','StripeOnlineAccess','StripeStaffSession'
]);
function enforceEntityAccess(req, entity, record, action) {
  if (entity === 'AdminMapLocation') {
    const err = new Error('Map locations are available only through their dedicated workflow'); err.status = 403; throw err;
  }
  if (entity === 'StripeStaffSession') {
    const err = new Error('Staff authorization is available only through its dedicated workflow'); err.status = 403; throw err;
  }
  if (entity === 'Advertisement' && action === 'write') assertAdvertisementWrite(req);
  // Block generic CRUD for financial, wallet, and identity records. Dedicated
  // transactional services must enforce idempotency, audit and authorization.
  if (action === 'write' && protectedWorkflowEntities.has(entity)) {
    const err = new Error('This operation requires a dedicated, audited workflow'); err.status = 403; throw err;
  }
  // Merchant records are scoped by their own ID, not merchant_id.
  // This exception only permits reading the authenticated merchant.
  if (entity === 'Merchant' && !adminRoles.has(req.user?.role)) {
    const merchantId = req.merchantContext?.merchant_id ||
      req.user?.merchant_id;

    if (action === 'read' && ownMerchantRead(req, record)) {
      return;
    }

    const err = new Error('Merchant access denied');
    err.status = 403;
    throw err;
  }

  if (adminRoles.has(req.user?.role)) return;
  if (action === 'read' && publicReadEntities.has(entity)) return;
  if (!canManageEntity(req.user, entity, record || {}, action)) {
    const err = new Error('You do not have permission to access this entity record'); err.status = 403; throw err;
  }
}
const compare = (record, criteria = {}) => Object.entries(criteria).every(([key, wanted]) => {
  const actual = record?.[key];
  if (wanted && typeof wanted === 'object' && !Array.isArray(wanted)) {
    if ('$in' in wanted) return wanted.$in.includes(actual);
    if ('$ne' in wanted) return actual !== wanted.$ne;
    if ('$gt' in wanted) return actual > wanted.$gt;
    if ('$gte' in wanted) return actual >= wanted.$gte;
    if ('$lt' in wanted) return actual < wanted.$lt;
    if ('$lte' in wanted) return actual <= wanted.$lte;
    if ('$contains' in wanted) return String(actual ?? '').toLowerCase().includes(String(wanted.$contains).toLowerCase());
  }
  if (Array.isArray(wanted)) return wanted.includes(actual);
  return actual === wanted;
});
async function recordsFor(entity) {
  const [rows] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=?', [entity]);
  return rows.map(row => effectiveStakingRecord(entity,parseJson(row.record_json)));
}
function sortAndLimit(records, sort, limit) {
  if (sort) {
    const desc = sort.startsWith('-');
    const key = desc ? sort.slice(1) : sort;
    records.sort((a,b) => {
      const av = a?.[key] ?? '', bv = b?.[key] ?? '';
      if (av === bv) return 0;
      const cmp = av > bv ? 1 : -1;
      return desc ? -cmp : cmp;
    });
  }
  return records.slice(0, Math.min(Math.max(Number(limit) || 100, 1), 500));
}
async function writeRecord(entity, record, req) {
  record=effectiveStakingRecord(entity,record);
  if(entity==='Advertisement')record=normalizeManualAdvertisement(record,req);
  if(entity==='Chip'){assertIncludedChipAdmin(req,record);record=validateChipUSDPrices(record);}
  const now = new Date().toISOString();
  const item = { ...record, id: record.id || idFor(), created_date: record.created_date || now, updated_date: now };
  if(entity==='Ambassador')return saveAmbassadorWithAppSubmitApproval(item,req,record.updated_date);
  if(entity==='Chip'){
    const db=await pool.getConnection();try{await db.beginTransaction();
      const [[row]]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='Chip' AND id=? FOR UPDATE",[String(item.id)]);
      assertChipAppCatalogWrite(row?parseJson(row.record_json):null,item);
      await db.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?) ON DUPLICATE KEY UPDATE record_json=VALUES(record_json),updated_at=CURRENT_TIMESTAMP',[entity,String(item.id),JSON.stringify(item)]);
      await db.commit();return item;
    }catch(e){await db.rollback();throw e;}finally{db.release();}
  }
  if(entity==='Merchant'){
    const db=await pool.getConnection();try{await db.beginTransaction();
      const [[row]]=await db.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant' AND id=? FOR UPDATE",[String(item.id)]);
      const old=parseJson(row?.record_json),keys=['ambassador_id','dealer_id','north_referral_assignment','ambassador_assignment_version'];
      if(row)assertDedicatedCurrencyChange(old,item);
      await assertMerchantGatewaySettingsChange(req,old.settings,item.settings,db);
      for(const k of keys){if(Object.hasOwn(record,k)&&JSON.stringify(record[k]??null)!==JSON.stringify(old[k]??null))throw Object.assign(Error('Referral assignments require dedicated audited reconciliation'),{status:403});if(Object.hasOwn(old,k))item[k]=old[k];}
      await db.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?) ON DUPLICATE KEY UPDATE record_json=VALUES(record_json),updated_at=CURRENT_TIMESTAMP',[entity,String(item.id),JSON.stringify(item)]);
      await db.commit();return item;
    }catch(e){await db.rollback();throw e;}finally{db.release();}
  }
  await pool.query(
    `INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)
     ON DUPLICATE KEY UPDATE record_json=VALUES(record_json), updated_at=CURRENT_TIMESTAMP`,
    [entity, String(item.id), JSON.stringify(item)]
  );
  return item;
}
app.get('/api/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'openTILL SMPF API', database: 'mysql', timestamp: new Date().toISOString() }); }
  catch { res.status(503).json({ ok: false, error: 'Database unavailable' }); }
});

app.post('/api/admin/merchant-preview/start', requireAuth, requireAdmin, authRateLimit, async (req, res, next) => {
  try {
    if (!['super_admin','root_admin'].includes(req.user.role)) return res.status(403).json({ error: 'Super Admin required' });
    const merchantId = String(req.body?.merchant_id || '').trim();
    if (!merchantId || merchantId.length > 100) return res.status(400).json({ error: 'Valid merchant_id required' });
    const [rows] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1', ['Merchant', merchantId]);
    if (!rows.length) return res.status(404).json({ error: 'Merchant not found' });
    const merchant = parseJson(rows[0].record_json);
    if (['disabled','deleted','cancelled'].includes(String(merchant.status || '').toLowerCase())) return res.status(403).json({ error: 'Merchant is inactive' });
    const mode = req.body?.mode === 'full' ? 'full' : 'read_only';
    const token = signMerchantPreviewToken(req.user, merchantId, mode);
    await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.user.id,'merchant_preview_started','Merchant',merchantId,req.ip,JSON.stringify({ mode })]);
    res.json({ token, merchant_id: merchantId, merchant_name: merchant.business_name || merchant.display_name || 'Merchant', expires_in: 900, read_only: mode !== 'full', mode });
  } catch (error) { next(error); }
});
app.post('/api/admin/merchant-session/stop', requireAuth, async (req, res, next) => {
  try {
    if (!req.merchantContext || !req.actor) return res.status(403).json({ error: 'Active merchant session required' });
    await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.actor.id,'merchant_session_stopped','Merchant',req.merchantContext.session_id,req.ip,JSON.stringify({ merchant_id:req.merchantContext.merchant_id, mode:req.merchantContext.mode })]);
    res.json({ success:true });
  } catch (error) { next(error); }
});
app.get('/api/auth/me', requireAuth, (req,res,next) => currentAccount(req,res).catch(next));
app.patch('/api/auth/me', requireAuth, async (req, res, next) => {
  let conn;
  try {
    if (req.merchantContext) return res.status(403).json({ error: 'Administrator profile cannot be edited inside a merchant session' });
    const { name, patch } = profileUpdates(req.body);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [users] = await conn.query('SELECT id,name,email,role,status,profile,created_at FROM users WHERE id=? FOR UPDATE', [req.user.id]);
    const user = users[0];
    if (!user || user.status !== 'active') {
      await conn.rollback();
      return res.status(401).json({ error: 'Sign-in required' });
    }
    const profile = mergeProfile(user.profile, patch);
    await conn.query('UPDATE users SET name=?, profile=? WHERE id=?', [name ?? user.name, JSON.stringify(profile), user.id]);
    await conn.commit();
    res.json(publicUser({ ...user, name: name ?? user.name, profile }));
  } catch (error) {
    if (conn) await conn.rollback().catch(() => {});
    next(error);
  } finally { if (conn) conn.release(); }
});
app.post('/api/auth/invite', requireAuth, requireAdmin, authRateLimit, async(req,res,next)=>{
 try{
  const email=String(req.body.email||'').trim().toLowerCase(),name=String(req.body.name||req.body.full_name||'').trim(),role=String(req.body.role||'customer');
  if(!name||name.length>160||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!['customer','staff','builder','ambassador'].includes(role))return res.status(400).json({error:'Valid name, email and supported role required'});
  const [existing]=await pool.query('SELECT id,email,status FROM users WHERE email=?',[email]);
  let user=existing[0];
  if(user){const [wallets]=await pool.query('SELECT wallet_address FROM user_wallets WHERE user_id=?',[user.id]);if(wallets.length||!['active','pending'].includes(user.status))return res.status(409).json({error:'Account already activated or unavailable'});}
  else{user={id:crypto.randomUUID(),email};await pool.query('INSERT INTO users (id,name,email,password_hash,role,status,profile) VALUES (?,?,?,?,?,?,?)',[user.id,name,email,'!wallet-only',role,'pending',JSON.stringify({})]);}
  await inviteWallet(user);res.json({success:true,invitation_sent:true});
 }catch(e){next(e);}
});

// Entity CRUD: records are JSON documents stored durably in MySQL, with per-entity isolation.
app.use('/api/entities/:entity', (req,res,next) => {
  if (!['POST','PUT','PATCH','DELETE'].includes(req.method) || (req.method === 'POST' && req.path === '/filter')) return next();
  return requireAuth(req,res,() => stakingEntityWriteGuard(req,res,next));
});
app.get('/api/entities/:entity', entityReadAuth, async (req, res, next) => {
  try {
    const entity = safeEntity(req.params.entity);
    if(entity==='Merchant'&&['ambassador_id','dealer_id','north_referral_assignment','ambassador_assignment_version'].some(k=>Object.hasOwn(req.body?.updates||req.body||{},k)))return res.status(403).json({error:'Referral assignments require dedicated audited reconciliation'});
    const records = await recordsFor(entity);
    const visible = records.filter(record => { try { enforceEntityAccess(req, entity, record, 'read'); return true; } catch { return false; } });
    res.json(sortAndLimit(visible.map(record => publicEntityRecord(entity, record)), req.query.sort || '-created_date', req.query.limit));
  } catch (error) { next(error); }
});
app.post('/api/entities/:entity/filter', entityReadAuth, async (req, res, next) => {
  try {
    const entity = safeEntity(req.params.entity);
    if(entity==='Merchant'&&['ambassador_id','dealer_id','north_referral_assignment','ambassador_assignment_version'].some(k=>Object.hasOwn(req.body?.updates||req.body||{},k)))return res.status(403).json({error:'Referral assignments require dedicated audited reconciliation'});
    const records = await recordsFor(entity);
    const visible = records.filter(record => { try { enforceEntityAccess(req, entity, record, 'read'); return true; } catch { return false; } }).map(record => publicEntityRecord(entity, record)).filter(record => compare(record, req.body.criteria || {}));
    res.json(sortAndLimit(visible, req.body.sort || '-created_date', req.body.limit));
  } catch (error) { next(error); }
});
app.get('/api/entities/:entity/:id', entityReadAuth, async (req, res, next) => {
  try {
    const entity = safeEntity(req.params.entity);
    if(entity==='Merchant'&&['ambassador_id','dealer_id','north_referral_assignment','ambassador_assignment_version'].some(k=>Object.hasOwn(req.body?.updates||req.body||{},k)))return res.status(403).json({error:'Referral assignments require dedicated audited reconciliation'});
    const [rows] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1', [entity, req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Record not found' });
    const record = effectiveStakingRecord(entity,parseJson(rows[0].record_json));
    enforceEntityAccess(req, entity, record, 'read');
    // Only the public name card can come from a node. Always authorize the
    // primary record above and keep the remainder of the POS response local.
    if (entity==='Merchant' && req.flockRoute?.node && req.flockRoute.merchant===record.id) {
      Object.assign(record,await hostedMerchantCard(req,record));
    }
    res.json(publicEntityRecord(entity, record));
  } catch (error) { next(error); }
});
// Batch 74B: scoped, audited, UNPAID draft orders only.
// This handler intentionally precedes generic CRUD, which still blocks Order writes.
app.use('/api/entities/Order', requireAuth, async (req, res, next) => {
  if (!req.merchantPreview) return next();
  if (!['POST','PATCH','DELETE'].includes(req.method)) return next();
  if (req.merchantContext?.mode !== 'full' || !req.actor) return res.status(403).json({ error: 'Full merchant session required' });
  const merchantId = String(req.merchantContext.merchant_id);
  const sessionId = String(req.merchantContext.session_id);
  const id = req.path.match(/^\/([^/]+)$/)?.[1];
  const creating = req.method === 'POST' && req.path === '/';
  if (!creating && !(id && ['PATCH','DELETE'].includes(req.method))) return res.status(403).json({ error: 'Unsupported order operation' });
  const allowedFields = new Set(['merchant_id','location_id','order_number','station_id','station_name','customer_id','customer_name','items','subtotal','tax_amount','discount_amount','surcharge_amount','surcharge_label','tip_amount','total','payment_method','status','pos_mode','table_number','location','sent_to_customer_display','sent_to_kitchen','notes','order_type']);
  const immutable = new Set(['id','created_date','updated_date','payment_status','payment_details','payment_intent_id','stripe_payment_intent_id','stripe_charge_id','charge_id','transaction_id','refund_id','refunded_amount','paid_at','completed_at','ebt_amount','cash_received','change_due']);
  const draftStatuses = new Set(['preview','pending']);
  const safeMoney = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000000;
  const paymentLike = (v) => /^(paid|completed|captured|refunded|partially_refunded|disputed|succeeded|processing)$/i.test(String(v || ''));
  const isUnpaid = (r) => !paymentLike(r?.payment_status) && !r?.payment_intent_id && !r?.stripe_payment_intent_id && !r?.stripe_charge_id && !r?.transaction_id && !r?.paid_at && !r?.refunded_amount;
  const conn = await pool.getConnection();
  let inTransaction = false;
  try {
    await conn.beginTransaction(); inTransaction = true;
    const [existingRows] = creating ? [[]] : await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE', ['Order', id]);
    if (!creating && !existingRows.length) { await conn.rollback(); return res.status(404).json({ error: 'Order not found' }); }
    const old = creating ? null : parseJson(existingRows[0].record_json);
    if (old && String(old.merchant_id) !== merchantId) { await conn.rollback(); return res.status(403).json({ error: 'Order belongs to another merchant' }); }
    if (old && (!draftStatuses.has(old.status) || !isUnpaid(old))) { await conn.rollback(); return res.status(403).json({ error: 'Only unpaid draft orders may be modified' }); }
    const readiness = req.method === 'PATCH' && req.body?.status === 'ready_for_payment';
    if (readiness && (!old || !draftStatuses.has(old.status) || !isUnpaid(old) || Object.keys(req.body).some(k => k !== 'status'))) { await conn.rollback(); return res.status(403).json({ error: 'Only a standalone unpaid draft readiness transition is permitted' }); }
    const payload = req.method === 'DELETE' ? {} : req.body;
    if (req.method !== 'DELETE' && (!payload || typeof payload !== 'object' || Array.isArray(payload))) { await conn.rollback(); return res.status(400).json({ error: 'Order object required' }); }
    if (Object.keys(payload).some(k => !allowedFields.has(k) || immutable.has(k))) { await conn.rollback(); return res.status(403).json({ error: 'Protected or unsupported order fields' }); }
    if (payload.merchant_id != null && String(payload.merchant_id) !== merchantId) { await conn.rollback(); return res.status(403).json({ error: 'Merchant mismatch' }); }
    const nextOrder = req.method === 'DELETE' ? old : { ...(old || {}), ...payload, merchant_id: merchantId };
    if (req.method !== 'DELETE') {
      if (!(draftStatuses.has(nextOrder.status) || (readiness && nextOrder.status === 'ready_for_payment')) || !isUnpaid(nextOrder)) { await conn.rollback(); return res.status(403).json({ error: 'Only unpaid draft orders or validated readiness transition permitted' }); }
      if (readiness) {
        if (!nextOrder.items.length || !nextOrder.items.every(item => Number(item.quantity) > 0 && Number.isFinite(Number(item.unit_price)) && Number(item.unit_price) >= 0)) { await conn.rollback(); return res.status(400).json({ error: 'Cannot ready an empty or invalid order' }); }
        if (!Number.isFinite(Number(nextOrder.total)) || Number(nextOrder.total) <= 0) { await conn.rollback(); return res.status(400).json({ error: 'Positive order total required' }); }
        // Readiness does not certify prices. The payment endpoint must separately validate trusted pricing.
      }
      if (nextOrder.payment_method !== undefined && !['pending','unpaid','none',null].includes(nextOrder.payment_method)) { await conn.rollback(); return res.status(403).json({ error: 'Payment execution requires a dedicated workflow' }); }
      if (!Array.isArray(nextOrder.items) || nextOrder.items.length > 250 || nextOrder.items.some(item => !item || typeof item !== 'object' || !Number.isFinite(Number(item.quantity)) || Number(item.quantity) < 0 || Number(item.quantity) > 10000)) { await conn.rollback(); return res.status(400).json({ error: 'Invalid order items' }); }
      for (const key of ['subtotal','tax_amount','discount_amount','surcharge_amount','tip_amount','total']) if (nextOrder[key] != null && !safeMoney(nextOrder[key])) { await conn.rollback(); return res.status(400).json({ error: 'Invalid monetary value: ' + key }); }
      if (nextOrder.station_id) {
        const [stations] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1', ['Station', String(nextOrder.station_id)]);
        if (!stations.length || String(parseJson(stations[0].record_json).merchant_id) !== merchantId) { await conn.rollback(); return res.status(403).json({ error: 'Station does not belong to merchant' }); }
      }
      if (nextOrder.location_id) {
        const [locations] = await conn.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1', ['Location', String(nextOrder.location_id)]);
        if (!locations.length || String(parseJson(locations[0].record_json).merchant_id) !== merchantId) { await conn.rollback(); return res.status(403).json({ error: 'Location does not belong to merchant' }); }
      }
    }
    const orderId = creating ? idFor() : id;
    const now = new Date().toISOString();
    const record = req.method === 'DELETE' ? null : { ...nextOrder, id: orderId, created_date: old?.created_date || now, updated_date: now };
    if (creating) await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)', ['Order', orderId, JSON.stringify(record)]);
    else if (req.method === 'PATCH') await conn.query('UPDATE entity_records SET record_json=? WHERE entity_name=? AND id=?', [JSON.stringify(record), 'Order', orderId]);
    else await conn.query('DELETE FROM entity_records WHERE entity_name=? AND id=?', ['Order', orderId]);
    await conn.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.actor.id, (readiness ? 'merchant_session_order_ready_for_payment' : 'merchant_session_draft_order_' + (creating ? 'create' : req.method === 'PATCH' ? 'update' : 'delete')), 'Order', orderId, req.ip, JSON.stringify({ merchant_id: merchantId, session_id: sessionId, actor_email: req.actor.email, keys: Object.keys(payload) })]);
    await conn.commit(); inTransaction = false;
    return req.method === 'DELETE' ? res.json({ success: true }) : res.status(creating ? 201 : 200).json(record);
  } catch (error) { if (inTransaction) await conn.rollback().catch(() => {}); return next(error); }
  finally { conn.release(); }
});

app.post('/api/entities/:entity', requireAuth, async (req, res, next) => {
  try {
    const entity = safeEntity(req.params.entity);
    if(entity==='Merchant'&&['ambassador_id','dealer_id','north_referral_assignment','ambassador_assignment_version'].some(k=>Object.hasOwn(req.body?.updates||req.body||{},k)))return res.status(403).json({error:'Referral assignments require dedicated audited reconciliation'});
    if (entity === 'User') return res.status(403).json({ error: 'User records are managed through authentication endpoints' });
    enforceEntityAccess(req, entity, req.body || {}, 'write');
    const result = await writeRecord(entity, req.body || {},req);
    await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address) VALUES (?,?,?,?,?)', [req.user.id,'create',entity,String(result.id),req.ip]);
    res.status(201).json(result);
  } catch (error) { next(error); }
});
app.patch('/api/entities/:entity/update-many', requireAuth, async (req, res, next) => {
  try {
    const entity = safeEntity(req.params.entity);
    if(entity==='Merchant'&&['ambassador_id','dealer_id','north_referral_assignment','ambassador_assignment_version'].some(k=>Object.hasOwn(req.body?.updates||req.body||{},k)))return res.status(403).json({error:'Referral assignments require dedicated audited reconciliation'});
    if (adminOnlyEntities.has(entity) && !adminRoles.has(req.user.role)) return res.status(403).json({ error: 'Administrator permission required' });
    if (entity === 'User') return res.status(403).json({ error: 'User records are managed through authentication endpoints' });
    if (!req.body?.criteria || Object.keys(req.body.criteria).length === 0) return res.status(400).json({ error: 'Bulk update requires nonempty criteria' });
    if (['merchant_id','merchantId','tenant_id','tenantId','id','created_date'].some(k => Object.hasOwn(req.body.updates || {}, k))) return res.status(403).json({ error: 'Cannot change ownership or identity in bulk' });
    const records = (await recordsFor(entity)).filter(record => compare(record, req.body.criteria || {}));
    for (const record of records) enforceEntityAccess(req, entity, record, 'write');
    const updated = [];
    for (const record of records.slice(0, 200)) {
      const merged = { ...record, ...(req.body.updates || {}), id: record.id, created_date: record.created_date };
      enforceEntityAccess(req, entity, merged, 'write');
      updated.push(await writeRecord(entity, merged,req));
    }
    res.json({ updated: updated.length, records: updated });
  } catch (error) { next(error); }
});
app.patch('/api/entities/:entity/:id', requireAuth, async (req, res, next) => {
  try {
    const entity = safeEntity(req.params.entity);
    if(entity==='Merchant'&&['ambassador_id','dealer_id','north_referral_assignment','ambassador_assignment_version'].some(k=>Object.hasOwn(req.body?.updates||req.body||{},k)))return res.status(403).json({error:'Referral assignments require dedicated audited reconciliation'});
    if (entity === 'User') return res.status(403).json({ error: 'User records are managed through authentication endpoints' });
    const [rows] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1', [entity, req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Record not found' });
    const old = parseJson(rows[0].record_json);
    enforceEntityAccess(req, entity, old, 'write');
    const merged = { ...old, ...(req.body || {}), id: req.params.id, created_date: old.created_date };
    enforceEntityAccess(req, entity, merged, 'write');
    const result = await writeRecord(entity, merged,req);
    await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address,details) VALUES (?,?,?,?,?,?)', [req.user.id,'update',entity,String(result.id),req.ip,JSON.stringify({ keys: Object.keys(req.body || {}) })]);
    res.json(result);
  } catch (error) { next(error); }
});
app.delete('/api/entities/:entity/:id', requireAuth, async (req, res, next) => {
  try {
    const entity = safeEntity(req.params.entity);
    if(entity==='Merchant'&&['ambassador_id','dealer_id','north_referral_assignment','ambassador_assignment_version'].some(k=>Object.hasOwn(req.body?.updates||req.body||{},k)))return res.status(403).json({error:'Referral assignments require dedicated audited reconciliation'});
    if (entity === 'User') return res.status(403).json({ error: 'User records are managed through authentication endpoints' });
    const [existing] = await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? AND id=? LIMIT 1', [entity, req.params.id]);
    if (!existing[0]) return res.status(404).json({ error: 'Record not found' });
    enforceEntityAccess(req, entity, parseJson(existing[0].record_json), 'write');
    if(entity==='Ambassador')return res.json(await deleteAmbassadorWithAppSubmitApproval(req.params.id,req,parseJson(existing[0].record_json).updated_date));
    const [result] = await pool.query('DELETE FROM entity_records WHERE entity_name=? AND id=?', [entity, req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Record not found' });
    await pool.query('INSERT INTO audit_logs (user_id,action,entity_name,record_id,ip_address) VALUES (?,?,?,?,?)', [req.user.id,'delete',entity,String(req.params.id),req.ip]);
    res.json({ success: true });
  } catch (error) { next(error); }
});
app.post('/api/entities/:entity/bulk', requireAuth, async (req, res, next) => {
  try {
    const entity = safeEntity(req.params.entity);
    if(entity==='Merchant'&&['ambassador_id','dealer_id','north_referral_assignment','ambassador_assignment_version'].some(k=>Object.hasOwn(req.body?.updates||req.body||{},k)))return res.status(403).json({error:'Referral assignments require dedicated audited reconciliation'});
    if (entity === 'User') return res.status(403).json({ error: 'User records are managed through authentication endpoints' });
    const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 200) : [];
    if (adminOnlyEntities.has(entity) && !adminRoles.has(req.user.role)) return res.status(403).json({ error: 'Administrator permission required' });
    const results = [];
    for (const item of items) { enforceEntityAccess(req, entity, item || {}, 'write'); results.push(await writeRecord(entity, item || {},req)); }
    res.status(201).json(results);
  } catch (error) { next(error); }
});


// Uploaded files are stored locally; put this directory outside the public web root in production.
const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(root, 'storage', 'uploads'));
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES || 10485760), files: 1 },
  fileFilter: (_req, file, cb) => {
    if (hasPaymentCardData(file.originalname, {text:true})) return cb(Object.assign(new Error(CARD_INPUT_MESSAGE), {status:400}));
    const blocked = new Set(['text/html', 'image/svg+xml', 'application/javascript', 'text/javascript', 'application/x-msdownload']);
    if (blocked.has(String(file.mimetype || '').toLowerCase())) return cb(Object.assign(new Error('This file type is not allowed'), { status: 415 }));
    cb(null, true);
  },
});
async function handleUpload(req, res, isPrivate) {
  if (!req.file) return res.status(400).json({ error: 'Select a file to upload' });
  const id = idFor();
  let ext='.bin';
  if (!isPrivate) {
    try {
      ext=validateAdMedia({...req.file,buffer:await fs.promises.readFile(req.file.path)}).extension;
    } catch (error) {
      await fs.promises.unlink(req.file.path);
      if (!error.status) throw error;
      return res.status(error.status).json({error:'Choose a valid public image or video up to 10 MB. Keep personal documents private.'});
    }
  }
  const storedName = `${id}${ext}`;
  fs.renameSync(req.file.path, path.join(uploadDir, storedName));
  await pool.query('INSERT INTO uploads (id,user_id,original_name,stored_name,mime_type,size_bytes,is_private) VALUES (?,?,?,?,?,?,?)',
    [id, req.user?.id || null, req.file.originalname.slice(0,255), storedName, req.file.mimetype, req.file.size, isPrivate]);
  res.status(201).json({ id, name: req.file.originalname, size: req.file.size, content_type: req.file.mimetype, url: isPrivate ? null : `/api/uploads/${id}` });
}
app.post('/api/uploads', requireAuth, upload.single('file'), (req,res,next) => handleUpload(req,res,false).catch(next));
app.post('/api/uploads/private', requireAuth, upload.single('file'), (req,res,next) => handleUpload(req,res,true).catch(next));
app.get('/api/uploads/:id', async (req,res,next) => {
  try {
    const [rows] = await pool.query('SELECT * FROM uploads WHERE id=? LIMIT 1',[req.params.id]);
    const file = rows[0];
    if (!file || file.is_private) return res.status(404).json({error:'File not found'});
    res.set({'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"});
    res.sendFile(path.join(uploadDir,file.stored_name));
  } catch (error) { next(error); }
});

// Passwordless sign-in. The legacy function names are retained for frontend compatibility.
// Token secrets are never stored in plaintext; token consumption is atomic.
const magicRequestLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 5,
  key: req => `${req.ip}:${String(req.body?.email || '').trim().toLowerCase()}` });
const magicTokenHash = token => crypto.createHash('sha256').update(token).digest('hex');
const magicExpiryMs = 15 * 60 * 1000;
const validEmail = email => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

app.post('/api/functions/trackWebsiteAnalytics', rateLimit({ windowMs: 60_000, max: 30 }), async (req, res, next) => {
  try {
    const body = req.body || {};
    const allowedEvent = String(body.event_type || body.event || 'page_view').slice(0, 80);
    const pathName = String(body.path || body.page || '').slice(0, 500);
    const referrer = String(body.referrer || '').slice(0, 500);
    const userAgent = String(req.get('user-agent') || '').slice(0, 500);
    const ipHash = crypto.createHash('sha256').update(String(req.ip || 'unknown')).digest('hex');
    await writeRecord('WebsiteAnalytics', { event_type: allowedEvent, path: pathName, referrer, user_agent: userAgent, visitor_hash: ipHash, created_date: new Date().toISOString() });
    res.json({ success: true });
  } catch (error) { next(error); }
});
app.post('/api/functions/getPublicStats', rateLimit({ windowMs: 60_000, max: 60 }), async (_req, res, next) => {
  try {
    const [merchants, ambassadors, builders, customers] = await Promise.all([
      recordsFor('Merchant'), recordsFor('Ambassador'), recordsFor('Builder'), recordsFor('Customer')
    ]);
    const counts = publicCommunityCounts({ merchants, ambassadors, builders, customers });
    const totalRevenue = merchants.reduce((sum, item) => sum + (Number(item.total_revenue) || 0), 0);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, generatedAt: new Date().toISOString(), signupBonuses: await publicBonusOffers(), stats: {
      ...counts, totalMerchants: merchants.length, totalDealers: ambassadors.length,
      totalRevenue, totalBuilders: builders.length
    } });
  } catch (error) { next(error); }
});
app.post('/api/functions/getPublicMerchant', rateLimit({ windowMs: 60_000, max: 60 }), async (req, res, next) => {
  try {
    const merchantId = String(req.body?.merchant_id || req.query.merchant_id || '').slice(0, 100);
    if (!merchantId) return res.status(400).json({ success: false, error: 'merchant_id is required' });
    const merchants = await recordsFor('Merchant');
    const merchant = merchants.find(item => String(item.id) === merchantId);
    if (!merchant) return res.status(404).json({ success: false, error: 'Merchant not found' });
    const publicFields = ['id','business_name','display_name','referral_code'];
    const safeMerchant = Object.fromEntries(publicFields.filter(key => merchant[key] !== undefined).map(key => [key, merchant[key]]));
    Object.assign(safeMerchant, await hostedMerchantCard(req,merchant));
    const settings = merchant.settings && typeof merchant.settings === 'object' ? { ...merchant.settings } : {};
    delete settings.payment_gateways;
    delete settings.hardware;
    safeMerchant.settings = settings;
    safeMerchant.settings.demo_session = (isDemoSession(req) && req.merchantContext.merchant_id === merchantId) ||
      (!req.merchantPreview && merchant.is_demo===true && ['merchant_owner','merchant_admin','merchant_manager'].includes(req.user?.role) && parseJson(req.user.profile).merchant_id===merchantId);
    res.json({ success: true, merchant: safeMerchant });
  } catch (error) { next(error); }
});

// Additional low-risk legacy workflows ported from the original Base44 source.
// Public responses are deliberately allowlisted; writes enforce authenticated ownership.
app.post('/api/functions/getCherryConfig', rateLimit({ windowMs: 60_000, max: 60 }), (_req, res) => {
  const appId = String(process.env.CHERRY_APP_ID || '').trim();
  res.json({ appId, roomId: '', enabled: Boolean(appId) });
});

app.post('/api/functions/getAmbassadorByReferral', rateLimit({ windowMs: 60_000, max: 30 }), async (req, res, next) => {
  try {
    res.json(await publicAmbassadorReferral(pool,req.body||{}));
  } catch (error) { next(error); }
});

app.post('/api/functions/getMerchantByReferralCode', rateLimit({ windowMs: 60_000, max: 30 }), async (req, res, next) => {
  try {
    const code = String(req.body?.referral_code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ success: false, error: 'referral_code is required' });
    const [merchants, customers] = await Promise.all([recordsFor('Merchant'), recordsFor('Customer')]);
    const merchant = merchants.find(item => String(item.referral_code || '').toUpperCase() === code);
    if (merchant) return res.json({ success: true, merchant: { id: merchant.id, business_name: merchant.business_name, referral_code: merchant.referral_code }, referrer: { type: 'merchant', name: merchant.business_name, referral_code: merchant.referral_code } });
    const customer = customers.find(item => String(item.referral_code || '').toUpperCase() === code);
    if (customer) return res.json({ success: true, merchant: null, referrer: { type: 'customer', name: customer.name || 'openTILL Customer', referral_code: customer.referral_code } });
    return res.json({ success: false, error: 'No merchant found with this referral code.' });
  } catch (error) { next(error); }
});

app.post('/api/functions/getInvoicePublic', rateLimit({ windowMs: 60_000, max: 30 }), async (req, res, next) => {
  try {
    const invoiceId = String(req.body?.invoice_id || '').trim();
    const token = String(req.body?.token || '').trim();
    if (!invoiceId || !token) return res.status(400).json({ error: 'Missing invoice_id or token' });
    const [invoices, merchants] = await Promise.all([recordsFor('Invoice'), recordsFor('Merchant')]);
    const invoice = invoices.find(item => String(item.id) === invoiceId && typeof item.pay_token === 'string' && item.pay_token === token);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    const merchant = merchants.find(item => String(item.id) === String(invoice.merchant_id));
    res.json({ invoice: {
      id: invoice.id, invoice_number: invoice.invoice_number, customer_name: invoice.customer_name,
      customer_email: invoice.customer_email, amount: invoice.amount, currency: invoice.currency || 'USD',
      status: invoice.status, due_date: invoice.due_date, notes: invoice.notes, created_date: invoice.created_date
    }, merchant_name: merchant?.business_name || 'Merchant' });
  } catch (error) { next(error); }
});

app.post('/api/functions/getReservationAvailability', rateLimit({ windowMs: 60_000, max: 30 }), async (req, res, next) => {
  try {
    const merchantId = String(req.body?.merchant_id || req.query.merchant_id || '').trim();
    const date = String(req.body?.date || req.query.date || '').trim();
    if (!merchantId) return res.status(400).json({ success: false, error: 'merchant_id is required' });
    const [merchants, tables, reservations] = await Promise.all([
      recordsFor('Merchant'), recordsFor('RestaurantTable'), recordsFor('Reservation')
    ]);
    const merchant = merchants.find(item => String(item.id) === merchantId);
    if (!merchant) return res.status(404).json({ success: false, error: 'Merchant not found' });
    const activeTables = tables.filter(item => String(item.merchant_id) === merchantId && (item.is_active === true || item.is_active === 1 || item.is_active === 'true'));
    const activeStatuses = new Set(['pending', 'confirmed', 'seated']);
    const matchingReservations = date ? reservations.filter(item => String(item.merchant_id) === merchantId && String(item.reservation_date || '').slice(0, 10) === date && activeStatuses.has(String(item.status || '').toLowerCase())) : [];
    res.json({ success: true,
      merchant: { id: merchant.id, business_name: merchant.business_name, display_name: merchant.display_name },
      tables: activeTables.map(item => ({ id: item.id, name: item.name, table_number: item.table_number, capacity: item.capacity, section: item.section, shape: item.shape, status: item.status })),
      reservations: matchingReservations.map(item => ({ id: item.id, table_id: item.table_id, table_name: item.table_name, reservation_time: item.reservation_time, duration_minutes: item.duration_minutes, party_size: item.party_size, customer_name: item.customer_name, status: item.status }))
    });
  } catch (error) { next(error); }
});

app.post('/api/functions/generateReferralCode', requireAuth, rateLimit({ windowMs: 60_000, max: 10 }), async (req, res, next) => {
  try {
    const profile = parseJson(req.user.profile);
    const isAdmin = adminRoles.has(req.user.role);
    const ownMerchantId = req.user.merchant_id || profile.merchant_id || profile.merchantId;
    const targetId = String(req.body?.merchant_id || ownMerchantId || '').trim();
    if (!targetId) return res.status(400).json({ error: 'merchant_id required' });
    if (!isAdmin && String(ownMerchantId || '') !== targetId) return res.status(403).json({ error: 'Unauthorized: cannot modify another merchant' });
    const merchants = await recordsFor('Merchant');
    const merchant = merchants.find(item => String(item.id) === targetId)
      || (!isAdmin ? merchants.find(item => String(item.owner_email || '').toLowerCase() === String(req.user.email || '').toLowerCase()) : null);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found', merchant_id: targetId });
    if (merchant.referral_code) return res.json({ success: true, referral_code: merchant.referral_code, share_url:'https://main.opentill.io/?ref='+encodeURIComponent(merchant.referral_code), message: 'Existing referral code' });
    const slug = String(merchant.business_name || 'merchant').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'MERCHANT';
    let code = '';
    for (let i = 0; i < 12; i++) {
      code = `${slug}${crypto.randomBytes(3).toString('hex').slice(0, 4)}`.toUpperCase();
      if (!merchants.some(item => String(item.referral_code || '').toUpperCase() === code)) break;
      code = '';
    }
    if (!code) return res.status(500).json({ error: 'Failed to generate unique code' });
    await writeRecord('Merchant', { ...merchant, referral_code: code });
    res.json({ success: true, referral_code: code, share_url:'https://main.opentill.io/?ref='+encodeURIComponent(code), message: 'Referral code generated' });
  } catch (error) { next(error); }
});

app.post('/api/functions/checkMobileSession', rateLimit({ windowMs: 60_000, max: 60 }), async (req, res, next) => {
  try {
    const sessionId = String(req.body?.session_id || '').trim();
    if (!sessionId) return res.status(400).json({ error: 'Session ID required' });
    const sessions = await recordsFor('DeviceSession');
    const session = sessions.find(item => String(item.session_id || '') === sessionId && item.device_type === 'mobile' && item.status === 'online');
    if (!session) return res.json({ authenticated: false });
    if (req.user && String(req.user.id) === String(session.user_id || '')) {
      const [rows] = await pool.query('SELECT id,name,email,role,status,profile FROM users WHERE id=? LIMIT 1', [req.user.id]);
      const row = rows[0];
      if (row) {
        const profile = parseJson(row.profile);
        return res.json({ authenticated: true, user: {
          id: row.id, email: row.email, full_name: row.name, role: row.role,
          merchant_id: profile.merchant_id || profile.merchantId || null,
          dealer_id: profile.dealer_id || profile.ambassador_id || null,
          is_active: row.status === 'active'
        } });
      }
    }
    // An unowned or anonymous caller learns only whether the session exists.
    return res.json({ authenticated: true });
  } catch (error) { next(error); }
});

app.post('/api/functions/getDisplayOrders', rateLimit({ windowMs: 60_000, max: 240 }), async (req, res, next) => {
  try {
    const { merchant_id: rawMerchantId, station_id: rawStationId, mode, current_order_id: currentOrderId, session_id: sessionId } = req.body || {};
    const merchantId = String(rawMerchantId || '').trim();
    const stationId = String(rawStationId || '').trim();
    if (!merchantId) return res.status(400).json({ success: false, error: 'merchant_id is required' });
    const profile = parseJson(req.user?.profile);
    const userMerchantId = req.user?.merchant_id || profile.merchant_id || profile.merchantId;
    let authorized = Boolean(req.user && (adminRoles.has(req.user.role) || String(userMerchantId || '') === merchantId));
    if (req.user && userMerchantId && String(userMerchantId) !== merchantId && !adminRoles.has(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Forbidden: merchant mismatch' });
    }
    // Pairing credentials are mandatory for unauthenticated display access.
    // Legacy session IDs and public station IDs are not authentication credentials.
    const pairingId = String(req.body?.pairing_id || '');
    const deviceToken = String(req.get('x-device-token') || '');
    let pairedType = null;
    if (!authorized && /^[a-f0-9-]{36}$/.test(pairingId) && /^[a-f0-9]{64}$/.test(deviceToken)) {
      const [pairingRows] = await pool.query(
        "SELECT record_json FROM entity_records WHERE entity_name='DevicePairing' AND id=? LIMIT 1",
        [pairingId]
      );
      const pairing = pairingRows[0] ? parseJson(pairingRows[0].record_json) : null;
      const presentedHash = crypto.createHash('sha256').update(deviceToken).digest('hex');
      if (pairing && pairing.status === 'paired' && Date.parse(pairing.expires_at) > Date.now()
        && typeof pairing.token_hash === 'string' && /^[a-f0-9]{64}$/.test(pairing.token_hash)
        && crypto.timingSafeEqual(Buffer.from(presentedHash), Buffer.from(pairing.token_hash))
        && String(pairing.merchant_id) === merchantId
        && String(pairing.station_id) === stationId
        && ((mode === 'kitchen' && pairing.device_type === 'kitchen_display')
          || (mode === 'customer' && pairing.device_type === 'customer_display'))) {
        authorized = true;
        pairedType = pairing.device_type;
      }
    }
    if (!authorized) return res.status(401).json({ success: false, error: 'Authenticated merchant or paired display required' });
    if (pairedType && !stationId) return res.status(403).json({ success: false, error: 'Paired station required' });
    const orders = await recordsFor('Order');
    const merchantOrders = orders.filter(item => String(item.merchant_id || '') === merchantId && (!pairedType || String(item.station_id || '') === stationId));
    if (mode === 'kitchen') {
      const active = merchantOrders.filter(item => item.sent_to_kitchen === true && ['pending', 'processing'].includes(String(item.status || '').toLowerCase()) && (!stationId || String(item.station_id || '') === stationId));
      active.sort((a,b) => String(b.created_date || '').localeCompare(String(a.created_date || '')));
      return res.json({ success: true, orders: active.slice(0, 100) });
    }
    if (currentOrderId) {
      const currentOrder = merchantOrders.find(item => String(item.id) === String(currentOrderId)) || null;
      return res.json({ success: true, currentOrder });
    }
    const displayStatuses = new Set(['preview', 'approval', 'tip_selection', 'ready_for_payment']);
    const pending = merchantOrders.filter(item => displayStatuses.has(String(item.status || '').toLowerCase()) && !item.sent_to_customer_display && (!stationId || String(item.station_id || '') === stationId));
    pending.sort((a,b) => String(b.created_date || '').localeCompare(String(a.created_date || '')));
    return res.json({ success: true, pendingOrder: pending[0] || null });
  } catch (error) { next(error); }
});

app.use(merchantPaymentReportRoutes);
app.use(merchantPaymentInsightsRoutes);
app.use(posPaymentStatusRoutes);
app.use(solanaVaultRoutes);
app.use(chipsMarketplaceRoutes);
app.use(chipFeatureRoutes);
app.use('/api/functions', ambassadorProvisioning);
app.use('/api/functions', dealerAuthRoutes);

// The remaining legacy Deno functions are intentionally not silently emulated. Each must be ported
// and audited before it can perform money movement, wallet actions, rewards, payouts or admin changes.
app.use(activationRoutes);
app.post('/api/functions/:name', requireAuth, async (req, res) => {
  res.status(501).json({
    success: false,
    error: `The "${req.params.name}" workflow has not yet been migrated from the former serverless runtime.`,
    code: 'FUNCTION_MIGRATION_REQUIRED',
  });
});

// Keep unknown API paths out of the SPA/HTML error response.
const publicSeoReaders=createPublicSeoReaders({pool,getFeaturePages:getPublicFeaturePages});
app.use('/api/public/seo',createPublicSeoDataRouter(publicSeoReaders));
app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found', code: 'API_NOT_FOUND' }));

const staticDir = path.join(root, 'dist');
if (fs.existsSync(staticDir)) {
  app.use(createPublicSeoMiddleware({staticDir,...publicSeoReaders}));
  app.use(express.static(staticDir, {index:false}));
  app.use((_req,res) => res.status(404).set('X-Robots-Tag','noindex, nofollow').type('text/plain').send('Not found'));
}
app.use((err, _req, res, _next) => {
  const status = Number(err.status) || (err.code === 'ER_DUP_ENTRY' ? 409 : err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(safeOperationalError(err));
  const publicCodes=new Set(['SUB_AMBASSADORS_DISABLED','REFERRER_INACTIVE','SELF_REFERRAL','REFERRAL_CYCLE','REFERRAL_CONFLICT','WALLET_ALREADY_REGISTERED','EMAIL_ALREADY_REGISTERED']);
  res.status(status).json({ error: status >= 500 ? 'Internal server error' : err.code==='ER_DUP_ENTRY'?'A matching record already exists':err.message || 'Request failed',...(status<500&&publicCodes.has(err.code)?{code:err.code}:{}) });
});

await initializeDatabase();
await initializeFlock(pool);
await initializeFlockPayments(pool);
await initializeFlockInvitations(pool);
await initializeSecurityMonitor();
await initializePaymentAvailability();
await initializeCardGateways();
await initializeStripeMerchantPayments();
await initializeCardProcessing();
await initializeCardPointe();
await initializePayPalConfig();
await initializePayPalReaderSetup();
await initializePayPalPayments();
await initializeMoonPayCommerce();
startPayPalReconciliation();
await initializeNorthPayments();
await initializeNorthReversals();
await initializeNorthDemoPayments(pool);
await initializeDemoIntegrationLab(pool);
startMoonPayCommerceReconciliation();
await initializeVerticals();
await initializeDUCPlatformPayouts();
await initializeReferralAttribution();
await initializeMining();
await initializeNorthSubagents();
await initializeAmbassadorStripe();
await initializeAmbassadorUSDC();
await initializeAmbassadorNetwork();
await initializeReferralAutopay();
await initializeAppSubmit();
await initializeNorthBoarding();
await initializeForum();
await initializeSNS();
await initializeWalletCollectibles();
await initializeTaxForms();
await initializeFeaturePages();
await initializeNorthChannels();
await initializeNorthHostedReconciliation();
await seedBrochure(pool);
await initializeCustomerAuth(pool);
await initializeSignupBonuses();
await initializeDucDispenser();
await ensureAdCommerceSchema();
startAdReconciliation();
const bonusTimer = setInterval(() => { processSignupBonuses().catch(() => console.error('Signup bonus worker unavailable; payouts remain queued.')); }, 30000);
bonusTimer.unref();
let networkWorkerBusy=false;
const networkTimer=setInterval(async()=>{if(networkWorkerBusy)return;networkWorkerBusy=true;try{await buildNetworkBatch();await processReferralAutopay();}catch{console.error('Ambassador network batch remains queued; review network payout status.');}finally{networkWorkerBusy=false;}},60000);
networkTimer.unref();
startNorthRecurring();
startNorthHostedReconciliation();
startSNSReconciliation();
startNorthBoardingWorker();
startDailyIntent();
startAppSubmitAssignmentWorker();
startDUCPriceRefresh();
startChipDeploymentWorker(pool);
const stopChipWizardWorker = startChipWizardWorker(pool);
startSocialSchedulerWorker(pool);
void resumeSharing().catch(()=>console.error('Public file service unavailable. Check IPFS settings.'));
const securityMonitorWorker=createSecurityMonitorWorker({root}).start();
const stopFlock=startFlock();
const server = app.listen(port, '127.0.0.1', () => console.log(`openTILL SMPF API listening on 127.0.0.1:${port}`));
let shuttingDown = false;
const shutdown = (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received; shutting down openTILL SMPF`);
  stopChipWizardWorker();
  stopFlock();
  const stopSecurityMonitor=securityMonitorWorker.stop();
  const stopLocalAI = Promise.resolve().then(() => globalThis.openTILLStopLocalAI?.()).catch(() => console.error('Local AI shutdown could not be confirmed'));
  server.close(async () => { try { await Promise.allSettled([stopLocalAI,stopSecurityMonitor,stopSharing()]); await pool.end(); } finally { process.exit(0); } });
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
