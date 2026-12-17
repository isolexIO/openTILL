/**
 * Public search metadata shared by the HTTP renderer and browser router.
 * This is an explicit indexing allowlist, not an authentication policy.
 * Never pass authenticated entity results into the dynamic document arguments.
 */
export const PUBLIC_SITE_ORIGIN = 'https://main.opentill.io';
export const DEFAULT_PUBLIC_IMAGE = `${PUBLIC_SITE_ORIGIN}/opentill-utopia-hero-v1.jpg`;

const link = (href, label) => ({href, label});
const entry = (path, title, description, heading, content, links = [], image) => Object.freeze({
  path, title, description, heading, content: Object.freeze(content), links: Object.freeze(links), ...(image ? {image} : {}),
});

export const PUBLIC_PAGE_CATALOG = Object.freeze([
  entry('/flock','openTILL Flock | Host a Merchant Storefront Node',
    'Explore hosting a node for openTILL storefronts. Learn how to enroll, what your node serves and how verified merchant processing can earn DUC rewards.',
    'Birds of a feather ... right!?',
    ['Approved Flock operators host verified public storefront data for openTILL merchants. Nodes use outbound HTTPS and require Node.js 22 or later.',
      'DUC estimates depend on eligible net USD processing during verified service. Payment requires review and funding.'],
    [link('/userguide','Operator guide'),link('/','About openTILL')], PUBLIC_SITE_ORIGIN+'/flock-flight.webp'),
  entry('/', 'openTILL | Point of Sale, Payments & Merchant Tools',
    'Explore openTILL POS, inventory, online ordering, payments and feature Chips. Try the public POS demo before signing up.',
    'Point of sale for your business',
    ['openTILL brings point of sale, products, inventory, customer tools and optional feature Chips into a merchant workspace.',
      'Explore the basic POS demo, learn about individual features, and review the requirements for your payment and device setup.'],
    [link('/posdemo', 'Try the POS demo'), link('/features/inventory', 'Products and inventory'), link('/features/payment-options', 'Payment options'), link('/marketplace', 'Feature Chip marketplace'), link('/deviceshop', 'Device Shop'), link('/dealerlanding', 'Ambassador program'), link('/builders', 'Builder program'), link('/userguide', 'User Guide')]),
  entry('/ducdispenser', '$DUC Dispenser | Buy DUC with USDC | openTILL',
    'Buy DUC with USDC using your SMPF wallet or a compatible Solana wallet. Review the CoinGecko quote, purchase bonus and SOL costs before signing.',
    '$DUC Token Dispenser',
    ['Use your SMPF wallet or a compatible external Solana wallet to buy DUC with native USDC on Solana. Your USDC payment and DUC delivery settle together in one transaction.',
      'The dispenser uses the latest available CoinGecko price for each purchase quote. Review the quoted amount, receiving wallet, purchase bonus and SOL network or token-account costs before approving.',
      'Your selected wallet needs USDC and sufficient SOL. Purchases also require an enabled dispenser, available DUC inventory and a valid quote. If confirmation is delayed, check the existing transaction before starting another purchase.'],
    [link('/userguide', 'Dispenser and wallet instructions'), link('/marketplace', 'Explore feature Chips')],
    `${PUBLIC_SITE_ORIGIN}/duc-dispenser-vault-v1.png`),
  entry('/posdemo', 'Try the POS Demo | openTILL',
    'Explore a basic openTILL register without signing up. Browse sample products, build a cart and practice a simulated checkout with a demo receipt.',
    'Explore the openTILL POS',
    ['Try a register with sample products and a shopping cart before creating an openTILL account.',
      'Checkout and receipts in this public demo are simulated. No real orders, payments, customer records or hardware commands are created.'],
    [link('/userguide', 'Read the User Guide'), link('/industrydemo', 'Explore the pizza and gas station preview'), link('/features/payment-options', 'Learn about payment options')]),
  entry('/about', 'About openTILL | The Merchant Platform',
    'Learn about openTILL and its ecosystem of merchants, customers, ambassadors and builders, with modular tools for everyday business operations.',
    'About openTILL',
    ['openTILL connects merchants, customers, ambassadors and builders around everyday business tools.', 'Explore the platform, its modular features and the people who help merchants get started.'],
    [link('/contact', 'Contact openTILL'), link('/dealerlanding', 'Ambassador program'), link('/builders', 'Builder program')]),
  entry('/contact', 'Contact openTILL | Sales & Platform Questions',
    'Contact openTILL with questions about the merchant platform, POS features and getting started. Public guides and community support are also available.',
    'Contact openTILL',
    ['Get in touch about openTILL, your business and the tools you want to use.', 'For practical setup instructions, read the User Guide or visit community support.'],
    [link('/userguide', 'User Guide'), link('/community', 'Community support')]),
  entry('/deviceshop', 'Device Shop | POS Hardware & Accessories | openTILL',
    'Browse POS workstations, card readers, printers, scanners, scales and accessories. Check each listing for connection and payment-provider requirements.',
    'Device Shop',
    ['Browse hardware and accessories for your openTILL workspace, including workstations, printers, scanners, scales and card readers.', 'Compatibility depends on the exact model, connection method and configuration. Payment terminals also require the appropriate provider account and provisioning.'],
    [link('/features/customer-display', 'Customer displays'), link('/features/payment-options', 'Supported payment options'), link('/userguide', 'Device setup help')]),
  entry('/marketplace', 'Feature Chip Marketplace | openTILL',
    'Explore published openTILL feature Chips. Review each module’s capabilities, pricing, wallet requirements and activation conditions before choosing it.',
    'Feature Chip marketplace',
    ['Chips organize optional merchant capabilities into modules with their own terms and requirements.', 'Review a published listing for current pricing and activation availability. Some features require compatible hardware, wallet transactions or approved external accounts.'],
    [link('/features/feature-chips', 'How feature Chips work'), link('/builders', 'Build a Chip'), link('/userguide', 'Marketplace help')]),
  entry('/dealerlanding', 'Co-Branded Ambassador Program | openTILL',
    'Introduce merchants to openTILL through the co-branded ambassador program. Explore referral tools, training and commissions paid in USDC on Solana.',
    'The co-branded ambassador program',
    ['Help independent businesses discover openTILL and follow your merchant referrals from the ambassador dashboard.', 'Ambassador compensation depends on the applicable agreement and approved activity. Training covers prospecting, referrals, merchant demonstrations and platform tools.'],
    [link('/ambassadortraining', 'Ambassador Academy'), link('/posdemo', 'Public POS demo'), link('/userguide', 'Ambassador help')]),
  entry('/ambassadortraining', 'Ambassador Academy | openTILL Training',
    'Learn openTILL prospecting, referral tools, merchant demos, POS features and SMPF wallet basics. Read the course publicly and save progress when eligible.',
    'Ambassador Academy',
    ['A practical course covers prospecting, merchant relationships, referral attribution, platform demonstrations, POS features and SMPF basics.', 'Visitors can read the lessons and practice. Eligible signed-in ambassadors can save course progress to their account.'],
    [link('/dealerlanding', 'Ambassador program'), link('/posdemo', 'Practice with the POS demo'), link('/userguide', 'User Guide')]),
  entry('/builders', 'Builder Program | Create openTILL Feature Chips',
    'Build tools for merchants with openTILL Chips. Explore the builder program, submission requirements, review process and verified DUC payout wallets.',
    'Build what merchants need',
    ['Create a Chip that addresses a merchant workflow, document its setup and requirements, and submit a working package for review.', 'Approved marketplace terms govern availability and builder earnings. The builder guide explains the submission process.'],
    [link('/builderdocs', 'Builder guide'), link('/marketplace', 'Explore feature Chips')]),
  entry('/builderdocs', 'Builder Guide | Chip Submission Documentation | openTILL',
    'Read openTILL’s Chip submission guide for builders, including package requirements, documentation, testing, integration review and release preparation.',
    'Chip submission guide',
    ['Learn how to prepare an openTILL Chip submission with source, installation instructions, a working demonstration and test information.', 'Review the documentation before submitting a module for platform integration review.'],
    [link('/builders', 'Builder program'), link('/marketplace', 'Marketplace')]),
  entry('/userguide', 'User Guide | openTILL Help & Setup Instructions',
    'Public openTILL help for merchants, customers, ambassadors, builders and drivers. Learn setup, POS workflows, wallets, devices and feature requirements.',
    'openTILL User Guide',
    ['Public help for merchants, customers, ambassadors, builders and drivers is available without signing in.', 'Choose an audience to explore setup and day-to-day workflows. The downloadable guide provides the same public instructions; administrator operations are kept separately.'],
    [link('/posdemo', 'Try the public POS demo'), link('/community', 'Community support'), link('/contact', 'Contact openTILL')]),
  entry('/community', 'Community Support | openTILL',
    'Get help from people who run, build and support openTILL. Explore community discussions, practical answers and resources for using the platform.',
    'Community support',
    ['Get help from people who run, build and support openTILL.', 'Explore community support and collaboration. Participation and any eligible answer rewards follow the platform’s current account and moderation requirements.'],
    [link('/userguide', 'User Guide'), link('/contact', 'Contact openTILL')]),
  entry('/blog', 'News & Insights | Solana, Payments & Web3 | openTILL',
    'Read openTILL’s news and insights feed covering Solana, payments, blockchain and Web3, with summaries and links to the original published sources.',
    'News & insights',
    ['Explore news about Solana, payments and the decentralized economy.', 'Browse topic summaries and follow the source links to read original articles.'],
    [link('/community', 'Community'), link('/', 'Explore openTILL')]),
  entry('/brochure', 'Platform Brochure | openTILL Features & Ecosystem',
    'Explore the openTILL brochure for POS workflows, merchant tools, feature Chips and the ambassador and builder ecosystem. Review individual setup requirements.',
    'Explore the openTILL platform',
    ['The openTILL brochure introduces register workflows, merchant tools, wallets and the platform ecosystem.', 'Use the feature pages and User Guide to check setup requirements, current availability and external-provider conditions.'],
    [link('/posdemo', 'Try the public POS demo'), link('/features/modular-features', 'Modular merchant workspace'), link('/userguide', 'User Guide')]),
  entry('/industrydemo', 'Pizza Builder & Gas Station Preview | openTILL',
    'Explore the openTILL graphical pizza builder and gas station simulator. These interactive previews send no orders, payments or physical pump commands.',
    'Gas station & pizzeria preview',
    ['Try an interactive pizza builder or switch to the gas station simulator.', 'These previews use sample workflows only. No orders, payments or physical pump commands are sent.'],
    [link('/posdemo', 'Basic POS demo'), link('/userguide', 'Industry setup help')]),
  entry('/privacypolicy', 'Privacy Policy | openTILL',
    'Read the openTILL Privacy Policy for information about data collection, account information, security, retention, cookies and privacy-related questions.',
    'Privacy Policy', ['Read how openTILL describes its collection and use of information, retention, security and privacy practices.'], [link('/contact', 'Contact openTILL')]),
  entry('/termsofservice', 'Terms of Service | openTILL',
    'Review the openTILL Terms of Service, including account eligibility, acceptable use, platform services and the responsibilities associated with using openTILL.',
    'Terms of Service', ['Review the terms that apply to openTILL accounts, platform use and services.'], [link('/privacypolicy', 'Privacy Policy')]),
  entry('/license', 'Software License | openTILL',
    'Read openTILL’s software license information and the terms describing permitted use, software rights and applicable restrictions.',
    'Software license', ['Read openTILL’s software license information and the applicable permissions and restrictions.'], [link('/copyright', 'Copyright information')]),
  entry('/copyright', 'Copyright & Intellectual Property | openTILL',
    'Review openTILL copyright and intellectual property information, including notices about the platform’s software, branding and content.',
    'Copyright information', ['Read copyright and intellectual property notices for openTILL software, branding and content.'], [link('/license', 'Software license')]),
]);

// Account, financial, operational, tenant-specific and transaction pages stay out
// of the index even when their route is reachable before authentication.
export const PRIVATE_PAGE_PATHS = Object.freeze([
  '/aiassistant', '/aiwebsitegenerator', '/advertise', '/builderdashboard', '/builderonboarding',
  '/flockdashboard', '/flocklogin',
  '/customerdisplay', '/customerportal', '/customers', '/ducvault', '/dealeradmin',
  '/dealerdashboard', '/dealerhome', '/dealerlogin', '/dealeronboarding', '/departments', '/devicemonitor',
  '/devices', '/driverdashboard', '/emaillogin', '/featurepages', '/fundwallet', '/inventory', '/invoices', '/kitchendisplay',
  '/login', '/loyaltyprogram', '/magiclogin', '/merchantchips', '/merchantonboarding', '/merchantpayments',
  '/merchantsetup', '/modifiers', '/moonpay', '/moonpaycommercecheckout', '/motherboard', '/onlinemenu',
  '/onlineorders', '/onlinereservations', '/opentillpayments', '/orders', '/payinvoice', '/paypalcheckout', '/stripecheckout',
  '/pinlogin', '/pos', '/products', '/recipemanager', '/referraldashboard', '/reports', '/reservations',
  '/resetpassword', '/settings', '/signup', '/smpfwallet', '/smpfwalletadmin', '/smpfwalletonboarding',
  '/submitchip', '/subscriptions', '/superadmin', '/support', '/systemmenu', '/tablemanager', '/taxforms',
  '/users', '/walletloginpage',
  '/chipworkspace',
]);
const pagesByPath = new Map(PUBLIC_PAGE_CATALOG.map(page => [page.path, page]));
const privatePaths = new Set(PRIVATE_PAGE_PATHS);

export function seoText(value, max = 2000) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const end = text.slice(0, Math.max(0, max - 1));
  const boundary = end.lastIndexOf(' ');
  return `${boundary > max * 0.65 ? end.slice(0, boundary) : end}…`;
}

function publicResult(page, kind = 'static') {
  return {
    ...page, known: true, status: 200, kind, indexable: true,
    canonical: PUBLIC_SITE_ORIGIN + page.path, image: page.image || DEFAULT_PUBLIC_IMAGE, type: 'website',
  };
}

function notIndexed({known = true, status = 200, kind = 'private', path = '/'} = {}) {
  const missing = status === 404;
  return {
    known, status, kind, indexable: false, path, canonical: null, image: DEFAULT_PUBLIC_IMAGE, type: 'website',
    title: missing ? 'Page Not Found | openTILL' : 'openTILL | Account & Workspace',
    description: missing ? 'The requested openTILL page is unavailable.' : 'Sign in to your openTILL account to use your workspace and account services.',
    heading: missing ? 'Page unavailable' : 'openTILL', content: [], links: [],
  };
}

export const isPublicSeoChip = value => !!value && typeof value === 'object' && value.is_active === true && String(value.status).toUpperCase() === 'PUBLISHED';
const safeIdentity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const safeSlug = value => typeof value === 'string' && /^[a-z0-9-]{1,100}$/.test(value);
const retiredPublicFeatures = new Set(['external-terminals']);

export function publicFeatureSeoEntries(featurePages = []) {
  if (!Array.isArray(featurePages)) return [];
  const seen = new Set();
  return featurePages.flatMap(page => {
    if (!page || !safeSlug(page.slug) || retiredPublicFeatures.has(page.slug) || !seoText(page.title) || seen.has(page.slug)) return [];
    seen.add(page.slug);
    return [publicResult(entry(`/features/${page.slug}`, `${seoText(page.title, 160)} | openTILL`,
      seoText(page.summary || page.overview, 180), seoText(page.title, 160),
      [page.summary, page.overview, page.workflow, page.setup].map(value => seoText(value, 3500)).filter(Boolean),
      [link('/posdemo', 'Try the POS demo'), link('/userguide', 'Read the User Guide'), link('/marketplace', 'Explore feature Chips')]), 'feature')];
  });
}

export function publicChipSeoEntry(chip) {
  if (!isPublicSeoChip(chip) || !safeIdentity(chip.id) || !seoText(chip.name)) return null;
  const name = seoText(chip.name, 140);
  const description = seoText(chip.short_description || chip.long_description, 180) || `Explore the ${name} feature Chip. Review its requirements, current pricing and activation availability in the openTILL marketplace.`;
  return publicResult(entry(`/chipdetail?id=${encodeURIComponent(chip.id)}`, `${name} — Feature Chip | openTILL`, description,
    name, [description, seoText(chip.long_description, 3500), 'Review the listing for current pricing, billing terms and activation requirements. External services and hardware may require separate setup.'].filter(Boolean),
    [link('/marketplace', 'All feature Chips'), link('/features/feature-chips', 'How feature Chips work')]), 'chip');
}

export function publicBuilderSeoEntry(profile) {
  const builder = profile?.builder;
  if (!builder || !safeIdentity(builder.id) || !seoText(builder.display_name)) return null;
  const chips = Array.isArray(profile.chips) ? profile.chips.filter(chip => isPublicSeoChip(chip) && chip.builder_id === builder.id && safeIdentity(chip.id) && seoText(chip.name)) : [];
  if (!chips.length) return null;
  const name = seoText(builder.display_name, 120);
  const description = seoText(builder.bio, 180) || `Explore approved feature Chips by ${name} in the openTILL Marketplace. Review each published module's pricing, capabilities and activation requirements.`;
  return publicResult(entry(`/builderprofile?id=${encodeURIComponent(builder.id)}`, `${name} — Marketplace Builder | openTILL`, description,
    name, [description, `${chips.length} published ${chips.length === 1 ? 'Chip' : 'Chips'} available to explore. Each listing explains its pricing and activation requirements.`],
    [link('/marketplace', 'All Marketplace Chips'), ...chips.map(chip => link(`/chipdetail?id=${encodeURIComponent(chip.id)}`, seoText(chip.name, 140)))]), 'builder');
}

/** Dynamic arguments must come from the same public loaders used by the UI. */
export function resolvePublicSeo({pathname = '/', search = '', featurePages, chip, builderProfile, brochureEnabled, brochureSections} = {}) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || /[?#\\\u0000-\u0020]/.test(pathname)) {
    return notIndexed({known: false, status: 404, kind: 'missing', path: '/404'});
  }
  const originalPath = pathname.replace(/\/+$/, '') || '/';
  const lower = originalPath.toLowerCase();
  const normalized = ['/home', '/index.html'].includes(lower) ? '/' : lower;
  if (normalized === '/brochure' && brochureEnabled !== true) return notIndexed({kind: 'brochure', path: '/brochure'});
  if (pagesByPath.has(normalized)) return publicResult(pagesByPath.get(normalized));
  if (privatePaths.has(normalized)) return notIndexed({path: normalized});
  // Do not reflect order IDs, station tokens or private query parameters.
  if (/^\/receipt\/[^/]+$/i.test(originalPath) || /^\/mobile\/station\/[^/]+$/i.test(originalPath)) return notIndexed();

  const feature = originalPath.match(/^\/features\/([^/]+)$/i);
  if (feature) {
    if (!safeSlug(feature[1])) return notIndexed({status: 404, kind: 'missing', path: '/404'});
    if (retiredPublicFeatures.has(feature[1])) return { ...notIndexed({kind: 'retired', path: `/features/${feature[1]}`}), title: 'Standalone Card Terminals Retired | openTILL', description: 'The External card terminal gateway has been retired. Use an available supported payment provider; historical payment records remain available.' };
    if (!Array.isArray(featurePages)) return notIndexed({kind: 'feature', path: `/features/${feature[1]}`});
    return publicFeatureSeoEntries(featurePages).find(page => page.path === `/features/${feature[1]}`) || notIndexed({status: 404, kind: 'missing', path: '/404'});
  }
  if (normalized === '/chipdetail') {
    let ids;
    try { ids = new URLSearchParams(typeof search === 'string' ? search : '').getAll('id'); } catch { ids = []; }
    if (ids.length !== 1 || !safeIdentity(ids[0])) return notIndexed({status: 404, kind: 'missing', path: '/404'});
    if (chip === undefined) return notIndexed({kind: 'chip', path: '/chipdetail'});
    if (chip?.id !== ids[0]) return notIndexed({status: 404, kind: 'missing', path: '/404'});
    return publicChipSeoEntry(chip) || notIndexed({status: 404, kind: 'missing', path: '/404'});
  }
  if (normalized === '/builderprofile') {
    const ids = new URLSearchParams(typeof search === 'string' ? search : '').getAll('id');
    if (ids.length !== 1 || !safeIdentity(ids[0])) return notIndexed({status: 404, kind: 'missing', path: '/404'});
    if (builderProfile === undefined) return notIndexed({kind: 'builder', path: '/builderprofile'});
    if (builderProfile?.builder?.id !== ids[0]) return notIndexed({status: 404, kind: 'missing', path: '/404'});
    return publicBuilderSeoEntry(builderProfile) || notIndexed({status: 404, kind: 'missing', path: '/404'});
  }
  const brochure = originalPath.match(/^\/brochure\/feature\/([^/]+)$/i);
  if (brochure) {
    const id = brochure[1];
    if (!safeIdentity(id)) return notIndexed({status: 404, kind: 'missing', path: '/404'});
    if (brochureEnabled !== true) return notIndexed({kind: 'brochure', path: '/brochure'});
    if (!Array.isArray(brochureSections)) return notIndexed({kind: 'brochure', path: '/brochure'});
    const section = brochureSections.find(value => value?.id === id) || (/^(0|[1-9]\d*)$/.test(id) ? brochureSections[Number(id)] : null);
    if (!section || !seoText(section.title)) return notIndexed({status: 404, kind: 'missing', path: '/404'});
    const title = seoText(section.title, 150), description = seoText(section.description, 180);
    const canonicalId = safeIdentity(section.id) ? section.id : id;
    return publicResult(entry(`/brochure/feature/${canonicalId}`, `${title} — Platform Brochure | openTILL`, description,
      title, [description, ...(Array.isArray(section.bullets) ? section.bullets.map(value => seoText(value, 600)) : [])].filter(Boolean),
      [link('/brochure', 'Platform brochure'), link('/userguide', 'Read the User Guide')]), 'brochure');
  }
  return notIndexed({known: false, status: 404, kind: 'missing', path: '/404'});
}
