import {hasPaymentCardData,CARD_INPUT_MESSAGE} from '../../shared/payment-card-policy.js';
import { walletProof } from '../lib/walletProof.js';
import { authHref, requireMainWallet } from '../lib/canonicalAuth.js';

const API_BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');
const TOKEN_KEY = 'opentill_access_token';
const PREVIEW_ORIGINAL_KEY = 'opentill_preview_original_token';
const clearPreviewState = () => {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(PREVIEW_ORIGINAL_KEY);
  window.sessionStorage.removeItem('opentill_preview_merchant_name');
};

const getToken = () => {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_KEY);
};
const setToken = (token) => {
  if (typeof window !== 'undefined') {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  }
};
async function request(path, options = {}) {
  if (path === '/api/wallet/challenge') {
    const {purpose, invitation} = JSON.parse(options.body);
    requireMainWallet(purpose, invitation);
  }
  if (path === '/api/wallet/verify' || path === '/api/auth/login') requireMainWallet('login');
  if (path === '/api/auth/register') requireMainWallet('signup');
  // Reject accidental card entry before the common API client sends it.
  // The server enforces the same policy independently of this client.
  const rejectCardInput = () => {
    throw Object.assign(new Error(CARD_INPUT_MESSAGE), {status:400, data:{code:'CARD_DATA_NOT_ALLOWED',error:CARD_INPUT_MESSAGE}});
  };
  if (typeof options.body === 'string' && options.body.length && hasPaymentCardData(JSON.parse(options.body))) rejectCardInput();
  if (options.body instanceof FormData) {
    for (const [key, value] of options.body.entries()) {
      if (hasPaymentCardData({[key]:typeof value === 'string' ? value : value.name},{text:true})) rejectCardInput();
    }
  }
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && options.body !== undefined) headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    // A failed session check can finish after a new login or during merchant preview.
    if (response.status===401 && body?.error==='Sign-in required' && path==='/api/auth/me' && (options.method||'GET')==='GET' &&
        token && getToken()===token && typeof window.sessionStorage?.getItem==='function' && !window.sessionStorage.getItem(PREVIEW_ORIGINAL_KEY)) setToken(null);
    const error = new Error(body?.error || body?.message || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = body;
    throw error;
  }
  return body;
}

const entity = (name) => ({
  list: (sort = '-created_date', limit = 100) => request(`/api/entities/${encodeURIComponent(name)}?sort=${encodeURIComponent(sort)}&limit=${limit}`),
  filter: (criteria = {}, sort = '-created_date', limit = 100) => request(`/api/entities/${encodeURIComponent(name)}/filter`, { method: 'POST', body: JSON.stringify({ criteria, sort, limit }) }),
  get: (id) => request(`/api/entities/${encodeURIComponent(name)}/${encodeURIComponent(id)}`),
  create: (data) => request(`/api/entities/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify(data) }),
  update: (id, data) => request(`/api/entities/${encodeURIComponent(name)}/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id) => request(`/api/entities/${encodeURIComponent(name)}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  bulkCreate: (items) => request(`/api/entities/${encodeURIComponent(name)}/bulk`, { method: 'POST', body: JSON.stringify({ items }) }),
  updateMany: (criteria, updates) => request(`/api/entities/${encodeURIComponent(name)}/update-many`, { method: 'PATCH', body: JSON.stringify({ criteria, updates }) }),
  subscribe: () => ({ unsubscribe() {} }),
});

const entityNames = [
  'Advertisement','AffiliateProduct','Ambassador','AuditLog','BrochureSettings','Builder','BuilderPayout','BuilderSplashSettings','ChainLinkOrder','Chip','ChipMint','ChipSubmission','ChipSubscription','ComplianceRule','CustomDomain','Customer','CustomerMerchantLink','CustomerRedemption','DUCReward','DUCStake','DUCVaultSettings','DUCWalletSettings','DealerCommission','DealerLandingSettings','DealerPayout','DealerPayoutItem','DeliveryJob','Department','DeviceSession','DeviceShopOrder','DeviceShopProduct','Employee','Feedback','GeneratedWebsite','Invoice','LandingPageSettings','Lead','LeadList','Location','MarketingCampaign','MarketingContent','Merchant','MerchantInventory','MerchantNotification','MerchantReferral','MerchantSettings','ModifierGroup','MotherboardInstall','OnlineOrder','Order','PlatformSettings','Product','Recipe','Reservation','RestaurantTable','Reward','StaffEarning','Station','StockAlert','Subscription','SubscriptionPlan','SupportTicket','SurchargeSettlement','SystemLog','TimeEntry','User','WalletAdminAudit','WebsiteAnalytics','cLINKReward','cLINKVaultSettings','Query'
];
const entities = Object.fromEntries(entityNames.map((name) => [name, entity(name)]));

export const openTILL = {
  platformFiles: body => request('/api/admin/platform-files',{method:'POST',body:body instanceof FormData?body:JSON.stringify(body),cache:'no-store'}),
  chipWizard: (action,body={}) => request('/api/builder/chip-wizard/'+encodeURIComponent(action),{method:'POST',body:JSON.stringify(body)}),
  sns: (action,body={}) => request('/api/sns/'+encodeURIComponent(action),{method:'POST',body:JSON.stringify(body)}),
  publicCatalog: kind => request('/api/public/catalog/'+encodeURIComponent(kind)),
  publicOnlineMenu: id => request('/api/public/online-menu/'+encodeURIComponent(id),{cache:'no-store'}),
  publicPaymentGateways: () => request('/api/public/payment-gateways', {cache:'no-store'}),
  publicChip: id => request('/api/public/catalog/chips/'+encodeURIComponent(id)),
  publicBuilder: id => request('/api/public/builders/'+encodeURIComponent(id), {cache:'no-store'}),
  uploadChipPackage: (builderId,file) => { const form=new FormData();form.append('builder_id',builderId);form.append('file',file);return request('/api/builder/chip-packages',{method:'POST',body:form}); },
  chipAppRuntime: id => request('/api/merchant/chip-apps/'+encodeURIComponent(id)+'/runtime',{cache:'no-store'}),
  chipAppStorage: (id,runtimeId) => request('/api/merchant/chip-apps/'+encodeURIComponent(id)+'/storage',{cache:'no-store',headers:{'X-Chip-Runtime':runtimeId}}),
  saveChipAppStorage: (id,runtimeId,data) => request('/api/merchant/chip-apps/'+encodeURIComponent(id)+'/storage',{method:'PUT',headers:{'X-Chip-Runtime':runtimeId},body:JSON.stringify(data)}),
  previewChipApp: (id,data) => request('/api/admin/chip-submissions/'+encodeURIComponent(id)+'/app-preview',data?{method:'POST',body:JSON.stringify(data)}:{cache:'no-store'}),
  chipDeployment: (id,{admin=false,prepare=false}={}) => request('/api/'+(admin?'admin':'builder')+'/chip-submissions/'+encodeURIComponent(id)+'/deployment',prepare?{method:'POST',body:'{}'}:{cache:'no-store'}),
  chipAppService: (id,runtimeId,service,data,{preview=false}={}) => request('/api/'+(preview?'admin/chip-submissions':'merchant/chip-apps')+'/'+encodeURIComponent(id)+'/services/'+encodeURIComponent(service),{method:'POST',headers:{'X-Chip-Runtime':runtimeId},body:JSON.stringify(data)}),
  reviewChipSubmission: (id, data) => request('/api/admin/chip-submissions/'+encodeURIComponent(id)+'/review', {method:'POST',body:JSON.stringify(data)}),
  merchantSetup: data => request('/api/merchant/setup',data?{method:'POST',body:JSON.stringify(data)}:{}),
  deliveryPrep: location => request('/api/merchant/delivery-prep'+(location===undefined?'':'?location='+encodeURIComponent(location)),{cache:'no-store'}),
  saveDeliveryPrep: data => request('/api/merchant/delivery-prep',{method:'PUT',body:JSON.stringify(data),cache:'no-store'}),
  previewCloseout: ({merchant_id,day,zone}) => request('/api/merchant/closeout-preview?'+new URLSearchParams({
    merchant_id,zone,...(day?{day}:{})
  }),{cache:'no-store'}),
  chipPurchases: () => request('/api/merchant/chip-purchases'),
  chipPurchaseFeatures: () => request('/api/merchant/chip-purchases/features', {cache:'no-store'}),
  prepareChip: data => request('/api/merchant/chip-purchases/prepare',{method:'POST',body:JSON.stringify(data)}),
  chipPurchaseAction: (id,action,data={}) => request('/api/merchant/chip-purchases/'+encodeURIComponent(id)+'/'+action,{method:'POST',body:JSON.stringify(data)}),
  featurePages: () => request('/api/public/feature-pages'),
  saveFeaturePage: (slug,body) => request('/api/admin/feature-pages/'+encodeURIComponent(slug),{method:'POST',body:JSON.stringify(body)}),
  taxForms: (action,body={}) => request('/api/tax/'+encodeURIComponent(action),{method:'POST',body:JSON.stringify(body)}),
  ambassadorUSDC: (action,body={}) => request('/api/ambassador-payments/usdc/'+encodeURIComponent(action),{method:'POST',body:JSON.stringify(body)}),
  appSubmit: (action, body = {}) => request('/api/ambassador-appsubmit/' + encodeURIComponent(action), {method:'POST',body:JSON.stringify(body)}),
  forum: (action, body) => request('/api/forum/' + action, body === undefined ? {} : {method:'POST',body:JSON.stringify(body)}),
  ambassadorPayments: (action, body = {}) => request('/api/ambassador-payments/' + encodeURIComponent(action), {method:'POST',body:JSON.stringify(body)}),
  signupBonus: {
    admin: () => request('/api/signup-bonus/admin'),
    save: body => request('/api/signup-bonus/admin', { method: 'PUT', body: JSON.stringify(body) }),
    authorizeVault: body => request('/api/signup-bonus/admin/authorize', { method: 'POST', body: JSON.stringify(body) }),
    submitVaultAuthorization: body => request('/api/signup-bonus/admin/authorize/submit', { method: 'POST', body: JSON.stringify(body) }),
    vaultAuthorizationStatus: id => request('/api/signup-bonus/admin/authorize/' + encodeURIComponent(id)),
    challenge: (address, token) => request('/api/signup-bonus/wallet/challenge', { method: 'POST', headers: token ? { 'X-Customer-Bonus-Session': token } : {}, body: JSON.stringify({ address }) }),
    claim: (body, token) => request('/api/signup-bonus/wallet/claim', { method: 'POST', headers: token ? { 'X-Customer-Bonus-Session': token } : {}, body: JSON.stringify(body) }),
    status: token => request('/api/signup-bonus/wallet/status', { headers: token ? { 'X-Customer-Bonus-Session': token } : {} }),
  },
  adminCustomers: { list: ({ search = '', page = 1 } = {}) => request('/api/admin/customers?' + new URLSearchParams({ search, page })), get: id => request('/api/admin/customers/' + encodeURIComponent(id)) },
  entities,
  terms: {
    get: (role, version) => request(`/api/signup-terms/${encodeURIComponent(role)}${version ? '?version=' + encodeURIComponent(version) : ''}`),
    invitation: invitation => request('/api/signup-terms/invitation', { method: 'POST', body: JSON.stringify({ invitation }) }),
    publish: (role, draft) => request(`/api/signup-terms/admin/${encodeURIComponent(role)}`, { method: 'PUT', body: JSON.stringify(draft) }),
    receipt: userId => request('/api/signup-terms/receipt' + (userId ? '?user_id=' + encodeURIComponent(userId) : '')),
  },
  auth: {
    isMerchantPreview: () => typeof window !== 'undefined' && !!window.sessionStorage.getItem(PREVIEW_ORIGINAL_KEY),
    startMerchantPreview: async (merchantId, mode = 'read_only') => {
      if (typeof window === 'undefined') throw new Error('Browser required');
      if (window.sessionStorage.getItem(PREVIEW_ORIGINAL_KEY)) {
        // Reconcile stale markers with server identity, and allow switching
        // merchants without trapping the administrator in an expired preview.
        let user;
        try { user = await request('/api/auth/me'); }
        catch (error) { if (![401, 403].includes(error.status)) throw error; }
        if (user && !user.is_impersonating) clearPreviewState();
        else await openTILL.auth.stopMerchantPreview();
      }
      const original = getToken();
      if (!original) throw new Error('Sign in as Super Admin first');
      const result = await request('/api/admin/merchant-preview/start', { method: 'POST', body: JSON.stringify({ merchant_id: merchantId, mode }) });
      window.sessionStorage.setItem(PREVIEW_ORIGINAL_KEY, original);
      window.sessionStorage.setItem('opentill_preview_merchant_name', result.merchant_name);
      setToken(result.token);
      window.localStorage.removeItem('pinLoggedInUser');
      window.localStorage.removeItem('pinSessionToken');
      return result;
    },
    stopMerchantPreview: async () => {
      if (typeof window === 'undefined') return;
      const original = window.sessionStorage.getItem(PREVIEW_ORIGINAL_KEY);
      // Local restoration must work even after preview expiry or a network
      // failure. Revocation is attempted while the preview token is still active.
      let revocationError = null;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        if (original && getToken() !== original) {
          await request('/api/admin/merchant-session/stop', { method: 'POST', signal: controller.signal });
        }
      } catch (error) { revocationError = error; }
      finally { clearTimeout(timeout); }
      if (original) setToken(original);
      clearPreviewState();
      window.localStorage.removeItem('pinLoggedInUser');
      window.localStorage.removeItem('impersonationData');
      return { restored: Boolean(original), revocation_pending: Boolean(revocationError && ![401, 403].includes(revocationError.status)) };
    },
    me: async () => {
      const checkedToken=getToken();
      try {
        const user = await request('/api/auth/me', { cache: 'no-store' });
        if (typeof user?.role !== 'string' || !user.role) throw new Error('Unable to verify account');
        if (!user.is_impersonating) clearPreviewState();
        window.localStorage.setItem('pinLoggedInUser', JSON.stringify(user));
        return user;
      } catch (error) {
        if ([401, 403].includes(error.status) && (!getToken() || getToken()===checkedToken)) {
          window.localStorage.removeItem('pinLoggedInUser');
          window.localStorage.removeItem('pinSessionToken');
        }
        throw error;
      }
    },
    inviteWallet: (user_id) => request('/api/wallet/invite', {method:'POST', body:JSON.stringify({user_id})}),
    createWalletChallenge: async ({ address, purpose = 'login', invitation, termsAcceptance, registration }) => {
      if (openTILL.auth.isMerchantPreview()) throw new Error('Exit merchant preview before authenticating a wallet');
      return request('/api/wallet/challenge', { method: 'POST', body: JSON.stringify({
        address,
        purpose,
        ...(invitation ? { invitation } : {}),
        ...(termsAcceptance ? { terms_acceptance: termsAcceptance } : {}),
        ...(registration ? { registration } : {}),
      }) });
    },
    verifyWalletChallenge: async ({ nonce, address, signature, purpose = 'login' }, { signal } = {}) => {
      if (openTILL.auth.isMerchantPreview()) throw new Error('Exit merchant preview before authenticating a wallet');
      const result = await request('/api/wallet/verify', { signal, method: 'POST', body: JSON.stringify({ nonce, address, signature }) });
      // A late response must never replace a session after the user changed wallets.
      if (signal?.aborted) throw new Error('Sign-in cancelled.');
      if (!result?.success || !result.user || typeof result.token !== 'string' || !result.token) throw new Error('Wallet authentication failed');
      if (purpose !== 'link') {
        clearPreviewState();
        setToken(result.token);
        window.localStorage.removeItem('dealerToken');
        window.localStorage.removeItem('dealerData');
        if (['ambassador', 'dealer_admin'].includes(result.user.role)) window.localStorage.setItem('dealerToken', result.token);
        window.localStorage.removeItem('pinLoggedInUser');
        window.localStorage.removeItem('pinSessionToken');
      }
      return result;
    },
    authenticateWallet: async (options) => {
      if (openTILL.auth.isMerchantPreview()) throw new Error('Exit merchant preview before authenticating a wallet');
      const result = await walletProof(request, options);
      if (options.purpose !== 'link') {
        clearPreviewState();
        setToken(result.token);
        window.localStorage.removeItem('dealerToken');
        window.localStorage.removeItem('dealerData');
        if (['ambassador','dealer_admin'].includes(result.user.role)) window.localStorage.setItem('dealerToken',result.token);
        window.localStorage.removeItem('pinLoggedInUser');
        window.localStorage.removeItem('pinSessionToken');
      }
      return result;
    },
    isAuthenticated: async () => { try { await request('/api/auth/me'); return true; } catch { return false; } },
    login: async (credentials, maybePassword) => {
      const payload = typeof credentials === 'string' ? { email: credentials, password: maybePassword } : credentials;
      const result = await request('/api/auth/login', { method: 'POST', body: JSON.stringify(payload || {}) });
      clearPreviewState();
      setToken(result.token);
      return result.user;
    },
    register: async (payload) => { const result = await request('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) }); setToken(result.token); return result.user; },
    logout: (redirect) => { if (typeof window !== 'undefined') { window.sessionStorage.removeItem(PREVIEW_ORIGINAL_KEY); window.sessionStorage.removeItem('opentill_preview_merchant_name'); window.localStorage.removeItem('pinLoggedInUser'); window.localStorage.removeItem('pinSessionToken'); window.localStorage.removeItem('dealerToken'); window.localStorage.removeItem('dealerData'); } setToken(null); if (redirect && typeof redirect === 'string' && typeof window !== 'undefined') window.location.assign(redirect); },
    updateMe: (updates) => request('/api/auth/me', { method: 'PATCH', body: JSON.stringify(updates) }),
    redirectToLogin: (returnTo) => { if (typeof window !== 'undefined') { const url = new URL('/Login', window.location.origin); if (returnTo) url.searchParams.set('returnTo', returnTo); window.location.assign(authHref(url.toString())); } },
    inviteUser: (payload) => request('/api/auth/invite', { method: 'POST', body: JSON.stringify(payload) }),
    logUserInApp: async () => request('/api/auth/me'),
  },
  functions: {
    invoke: async (name, payload = {}) => {
      // Display credentials are scoped to this browser tab, never to localStorage.
      // They are attached only to display-order reads and scoped display updates.
      let headers = {};
      if (['createSolanaPayTransaction','createPayPalCheckout','createMoonPayCommerceCheckout'].includes(name) && payload.mobile_token && typeof window !== 'undefined') {
        const access = window.sessionStorage.getItem('opentill_mobile_access_' + payload.mobile_token);
        if (access) payload = { ...payload, mobile_access_token: access };
      }
      if (['createMobileOrder','createMobileStripeCheckout','createMobileNorthCheckout','confirmMobileNorthCheckout','startMobileNorthTerminalPayment','getMobileTerminalPaymentStatus','completeMobileOrder'].includes(name) && typeof window !== 'undefined' && payload.token) {
        const mobileAccess = window.sessionStorage.getItem('opentill_mobile_access_' + payload.token);
        if (mobileAccess) payload = { ...payload, mobile_access_token: mobileAccess };
      }
      if (['registerDeviceSession','updateDeviceHeartbeat','disconnectDeviceSession'].includes(name) && typeof window !== 'undefined') {
        const mobileLink = window.location.pathname.match(/^\/mobile\/station\/([^/]+)\/?$/)?.[1];
        const mobileAccess = mobileLink && window.sessionStorage.getItem('opentill_mobile_access_' + mobileLink);
        if (mobileAccess) payload = { ...payload, mobile_access_token: mobileAccess };
      }
      if (['getDisplayOrders', 'updateDisplayOrder', 'createSolanaPayTransaction','createPayPalCheckout','createMoonPayCommerceCheckout'].includes(name) && typeof window !== 'undefined') {
        const raw = window.sessionStorage.getItem('opentill_display_pairing');
        if (raw) {
          try {
            const pairing = JSON.parse(raw);
            if (pairing.merchant_id === payload.merchant_id && (['updateDisplayOrder','createSolanaPayTransaction','createPayPalCheckout','createMoonPayCommerceCheckout'].includes(name) || String(pairing.station_id) === String(payload.station_id || '')) && pairing.expires_at && Date.parse(pairing.expires_at) > Date.now()) {
              payload = { ...payload, pairing_id: pairing.pairing_id };
              headers = { 'x-device-token': pairing.device_token };
            }
          } catch { window.sessionStorage.removeItem('opentill_display_pairing'); }
        }
      }
      const data = await request(`/api/functions/${encodeURIComponent(name)}`, { method: 'POST', headers, body: JSON.stringify(payload) });
      // Workflow tokens (station links, checkout references) are not login tokens.
      if (data?.token && data?.user && ['dealerAuth','emailPasswordLogin'].includes(name)) setToken(data.token);
      return { data };
    },
  },
  integrations: {
    Core: {
      UploadFile: async ({ file, ...metadata } = {}) => {
        const form = new FormData();
        if (file) form.append('file', file);
        Object.entries(metadata).forEach(([key, value]) => form.append(key, String(value)));
        const saved=await request('/api/uploads', { method: 'POST', body: form });
        return {...saved,file_url:saved.url};
      },
      UploadPrivateFile: async (args = {}) => {
        const form = new FormData();
        if (args.file) form.append('file', args.file);
        Object.entries(args).filter(([key]) => key !== 'file').forEach(([key, value]) => form.append(key, String(value)));
        return request('/api/uploads/private', { method: 'POST', body: form });
      },
    },
  },
};
export default openTILL;


