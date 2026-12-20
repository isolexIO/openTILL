import {solanaPayTerms, optionalServiceTerms, referralTerms, ambassadorTerms} from '../shared/commerce-terms.js';
import crypto from 'node:crypto';
import {bonusTerms} from '../shared/ambassador-bonus-terms.js';

export const signupRoles = { builder: 'Builder', merchant_owner: 'Merchant', customer: 'Customer', ambassador: 'Ambassador' };
const common = `These role terms apply to your openTILL account with Isolex Corporation, together with the general Terms of Service at /TermsOfService and Privacy Policy at /PrivacyPolicy. Review those documents before signing. Any separate written agreement for a specific service continues to apply.

Wallet access and electronic acceptance. You control the wallet used to sign up and are responsible for safeguarding it, verifying every signature request, and keeping your contact information accurate. Signing the short acceptance message records your agreement to the terms and version shown on the signup page for your account role. The unique reference in the message binds your signature to this request. Signing does not authorize a payment or token transfer. An EVM address and a Solana address are separate login identities. Contact support promptly if access is compromised.

Permitted use. Provide accurate information and use openTILL lawfully. Do not impersonate others, commit fraud, infringe intellectual property, misuse personal information, bypass access controls, or disrupt the service. You are responsible for the content and instructions you submit and for having authority to act for any business you register.

Service and costs. openTILL is a beta service and may change or experience interruptions. Fees, purchases, subscriptions, payouts and refunds are governed by the applicable published pricing, checkout disclosures or separate agreement. Signup alone does not authorize a payment. No token value, income, customer volume or business result is guaranteed.

${optionalServiceTerms}\n\nSolana Pay at checkout. ${solanaPayTerms.join('\n\n')}\n\nRecords and support. You can download these terms before signing and retain your wallet-signed acceptance afterward. Access requires an internet-connected browser capable of displaying and saving text and a wallet capable of signing messages. Contact openTILL support to request help accessing your records or to discuss account closure. These terms do not limit rights that applicable law makes non-waivable. Later edits do not rewrite a previously signed acceptance.`;
const roleText = {
  builder: `Builder responsibilities. You are responsible for the applications, integrations, websites, content and services you create or offer. Obtain required permissions and licenses; protect credentials and customer data; test your work; and disclose its scope, limitations, maintenance and support arrangements accurately. Follow platform security rules and applicable laws. Do not represent your work as approved, guaranteed or supplied by Isolex Corporation without authorization. Access to APIs, publishing, marketplace listings, rewards and payouts may depend on additional eligibility rules or agreements. You retain rights in your original work subject to licenses expressly granted under the applicable service terms.`,
  merchant_owner: `Merchant responsibilities. You confirm that you have authority to register and operate the business. You are responsible for your products and services, prices, tax obligations, inventory, staff access, customer notices, order fulfillment, refunds, disputes and compliance with laws applicable to your business. Sell only items you are authorized to sell. Payment processing is subject to the processor's terms, verification and approval; using openTILL does not guarantee processing availability or settlement. Do not submit sensitive card or customer data through unsupported channels. Hardware programs, subscriptions and other optional services have their own disclosed terms. Before offering Solana Pay, make sure any customer fee is allowed and clearly disclosed wherever you sell.\n\n${referralTerms}`,
  customer: `Customer responsibilities. Use your own authorized wallet and payment methods, provide accurate order and contact details, and review the seller, item, price, fees and fulfillment details before confirming a purchase. The merchant identified for an order is responsible for its products, fulfillment and merchant refund policy, subject to applicable law and any specific openTILL service commitment. Contact the merchant about an order and openTILL support about platform access. Rewards, discounts, tokens and promotional benefits are subject to their disclosed eligibility and availability rules; they are not guaranteed income or investment returns. Do not abuse promotions, submit fraudulent orders or misuse another person's information.\n\n${referralTerms}`,
  ambassador: `Ambassador responsibilities. Make accurate, supportable statements about openTILL and disclose your referral or compensation relationship clearly when promoting it. Follow applicable advertising, privacy, anti-spam and consumer protection requirements and respect requests not to be contacted. Do not promise earnings, token returns, payment approval or features that have not been authorized. You may not bind Isolex Corporation, collect payments on its behalf or present yourself as its employee or legal agent unless separately authorized in writing. Referral attribution, commissions, eligibility, reversals and payout timing are governed by the applicable ambassador program rules or separate agreement. Creating an account does not guarantee commissions.\n\n${referralTerms}\n\n${ambassadorTerms.join('\n\n')}\n\n${bonusTerms}`,
};
export const defaultSignupTerms = role => ({ title: `openTILL ${signupRoles[role]} Terms and Conditions`, content: `${common}\n\n${roleText[role]}` });
export const termsHash = ({ role, title, content }) => crypto.createHash('sha256').update(JSON.stringify({ role, title, content })).digest('hex');
const failure = (status, message) => { throw Object.assign(new Error(message), { status }); };
export function validateTermsDraft(role, raw) {
  if (!Object.hasOwn(signupRoles, role)) failure(400, 'Unsupported signup role');
  if (typeof raw?.title !== 'string' || typeof raw?.content !== 'string') failure(400, 'Terms title and content required');
  const title = raw.title.trim(), content = raw.content.trim();
  if (!title || title.length > 160 || !content || content.length > 8000 || Buffer.byteLength(content) > 24000) failure(400, 'Use a title up to 160 characters and terms up to 8,000 characters / 24 KB');
  return { role, title, content };
}
export async function initializeSignupTerms(db) {
  await db.query(`CREATE TABLE IF NOT EXISTS signup_terms_versions (
    id VARCHAR(100) PRIMARY KEY, role VARCHAR(40) NOT NULL, title VARCHAR(160) NOT NULL,
    content TEXT NOT NULL, sha256 CHAR(64) NOT NULL, created_by CHAR(36) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX idx_terms_role (role)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS signup_terms_current (
    role VARCHAR(40) PRIMARY KEY, version_id VARCHAR(100) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await db.query(`CREATE TABLE IF NOT EXISTS signup_terms_acceptances (
    id CHAR(36) PRIMARY KEY, user_id CHAR(36) NOT NULL UNIQUE, role VARCHAR(40) NOT NULL,
    version_id VARCHAR(100) NOT NULL, wallet_address VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    terms_sha256 CHAR(64) NOT NULL, signed_message MEDIUMTEXT NOT NULL, signature JSON NOT NULL,
    nonce_hash CHAR(64) NOT NULL UNIQUE, accepted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  for (const role of Object.keys(signupRoles)) {
    const draft = { role, ...defaultSignupTerms(role) }, id = role==='ambassador'?'initial-v5-ambassador':'initial-v4-' + role;
    await db.query('INSERT IGNORE INTO signup_terms_versions (id,role,title,content,sha256) VALUES (?,?,?,?,?)', [id, role, draft.title, draft.content, termsHash(draft)]);
    await db.query('INSERT IGNORE INTO signup_terms_current (role,version_id) VALUES (?,?)', [role, id]);
    // Only advance built-in defaults. User-published versions and signed receipts stay intact.
    const previous = ['initial-v1-' + role, 'initial-v2-' + role];
    if (role === 'ambassador') previous.push('initial-v3-ambassador','initial-v4-ambassador');
    for (const prior of previous) {
      await db.query('UPDATE signup_terms_current SET version_id=? WHERE role=? AND version_id=?', [id, role, prior]);
    }
  }
}
export async function getSignupTerms(db, role, version) {
  if (!Object.hasOwn(signupRoles, role)) failure(400, 'Unsupported signup role');
  const [rows] = version
    ? await db.query('SELECT id AS version,role,title,content,sha256,created_at FROM signup_terms_versions WHERE role=? AND id=?', [role, version])
    : await db.query('SELECT v.id AS version,v.role,v.title,v.content,v.sha256,v.created_at FROM signup_terms_versions v JOIN signup_terms_current c ON c.version_id=v.id AND c.role=v.role WHERE v.role=?', [role]);
  if (!rows[0]) failure(404, 'Terms version not found');
  return rows[0];
}
export async function termsForChallenge(db, role, acceptance) {
  const terms = await getSignupTerms(db, role);
  if (acceptance?.accepted !== true) failure(428, 'Review and accept the terms for your account role before signing');
  if (acceptance.version !== terms.version || acceptance.sha256 !== terms.sha256) failure(409, 'Terms have changed. Reload the terms and review them before signing');
  if (terms.sha256 !== termsHash(terms)) failure(409, 'Terms could not be verified. Reload before signing');
  return { role, version: terms.version, sha256: terms.sha256 };
}
export const acceptanceStatement = 'I have read and agree with the terms, conditions and privacy policy.';

// Keep the registration and versioned terms reference on the server. The unique
// digest covers the complete challenge, including its nonce and expiry.
export function walletSigningMessage(message) {
  const context = JSON.parse(message);
  if (context.format !== 'consent-v1') return message;
  const role = signupRoles[context.terms?.role];
  if (!role || !['signup','activate'].includes(context.purpose) || context.agreement !== acceptanceStatement) {
    failure(400, 'Invalid wallet acceptance request');
  }
  const reference = crypto.createHash('sha256').update(message).digest('base64url');
  return `${acceptanceStatement}\n\n${context.origin} · ${role} ${context.purpose === 'signup' ? 'signup' : 'activation'}\n${reference}`;
}
export async function saveTermsAcceptance(db, user, challenge, address, signature, nonceHash) {
  const snapshot = JSON.parse(challenge.message);
  if (!Object.hasOwn(signupRoles, user.role)) return;
  const terms = snapshot.terms;
  if (!terms || terms.role !== user.role || snapshot.agreement !== acceptanceStatement) failure(400, 'Signed role terms are missing or invalid');
  if (snapshot.format !== 'consent-v1' && terms.sha256 !== termsHash(terms)) failure(400, 'Signed terms are invalid');
  const published = await getSignupTerms(db, user.role, terms.version);
  if (published.sha256 !== terms.sha256 || termsHash(published) !== terms.sha256) failure(400, 'Signed terms do not match the published version');
  await db.query('INSERT INTO signup_terms_acceptances (id,user_id,role,version_id,wallet_address,terms_sha256,signed_message,signature,nonce_hash) VALUES (?,?,?,?,?,?,?,?,?)', [crypto.randomUUID(), user.id, user.role, terms.version, address, terms.sha256, walletSigningMessage(challenge.message), JSON.stringify(signature), nonceHash]);
}
