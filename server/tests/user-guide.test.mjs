import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {GUIDE_AUDIENCES,guideRole,guideSections,parsePublicGuide,searchGuide} from '../../src/components/support/userGuidePolicy.js';

const markdown=fs.readFileSync(new URL('../../public/opentill-user-guide.md',import.meta.url),'utf8');
const guide=parsePublicGuide(markdown),sections=guide.sections;

test('public guide and download share the current complete source',()=>{
  assert.equal(guide.updated,'2026-12-20');
  assert.match(markdown,/Daily POS leads[\s\S]*business email or phone/);
  assert.match(markdown,/Pay for site purchases with MoonPay/);
  assert.match(markdown,/Pay for site purchases with Stripe/);
  assert.match(markdown,/Renew plan[\s\S]+Review Stripe checkout[\s\S]+without setting up a merchant Stripe account/);
  assert.doesNotMatch(markdown,/Support subscriptions accept DUC and, when offered, MoonPay/);
  assert.match(markdown,/Cancel unpaid checkout/);
  assert.match(markdown,/unchecked monthly renewal option/);
  assert.match(markdown,/Stop automatic renewal/);
  assert.match(markdown,/Buy a Stripe reader[\s\S]+Buy from Stripe[\s\S]+Request a quote/);
  assert.doesNotMatch(markdown,/Accept new Stripe site payments/);
  for(const [role] of GUIDE_AUDIENCES)assert.ok(guideSections(sections,role).some(s=>s.content.some(a=>a.title==='Pay a one-time openTILL invoice')));
  assert.doesNotMatch(markdown,/Verify and save paused|Merchant API secret/);
  assert.equal(markdown,fs.readFileSync(new URL('../../docs/opentill-user-guide.md',import.meta.url),'utf8'));
  assert.ok(sections.length>=25);
  for(const id of ['advertising-with-duc','smpf-wallet-recovery','duc-dispenser','tokens-duc-prices','fund-your-wallet-with-stripe-and-swap-on-jupiter','customer-guide','builders-chip-submissions','ambassador-program-tools','delivery-driver-workflows'])assert.ok(sections.some(section=>section.id===id),id);
  for(const section of sections)for(const article of section.content)assert.ok(article.title&&article.content.length>30,article.title);
});

test('public source, search and every audience exclude Super Admin operations',()=>{
  assert.doesNotMatch(markdown,/super[\s_-]*admin|administrator setup|authorize the existing central vault|review & sign reward|connect the parent owner wallet/i);
  assert.ok(!GUIDE_AUDIENCES.some(([value])=>['admin','super_admin','root_admin'].includes(value)));
  for(const role of [...GUIDE_AUDIENCES.map(([id])=>id),'super_admin','root_admin','admin',undefined]){
    assert.ok(!guideSections(sections,role).some(section=>/admin|vault.*authoriz/i.test(section.title)));
    assert.equal(searchGuide(guideSections(sections,role),'Super Admin').length,0);
  }
});

test('Flock operator instructions describe the service and reward limitations',()=>{
  const section=sections.find(s=>s.id==='opentill-flock');
  assert.ok(section);
  const text=section.content.map(a=>a.content).join(' ');
  for (const label of ['node flock-node.mjs enroll','outbound HTTPS','least-loaded healthy node','verified hosting intervals','do not increase your wallet balance automatically']) assert.ok(text.includes(label));
});

test('Flock explains central account access, standby routing and reviewed payment limits publicly', () => {
  const flock = guideSections(sections, 'merchant').find(item => item.id === 'opentill-flock');
  const text = flock.content.map(article => article.content).join(' ');
  const landing = fs.readFileSync(new URL('../../src/pages/Flock.jsx', import.meta.url), 'utf8');
  for (const source of [text, landing]) {
    for (const phrase of ['Everyone signs up and signs in at', 'main.opentill.io', 'only after you sign in', 'home assignment', 'login session',
      'Request an invitation', 'Illustrative example', '100 merchants', 'least busy standby', 'within 50 ms', 'no node earns rewards',
      '75 seconds', 'eligible net USD processing', 'manual review', 'automatic payments', 'daily UTC limit', 'DUC transfer fees']) {
      assert.ok(source.includes(phrase), phrase);
    }
    assert.doesNotMatch(source, /one-time ticket|HTTPS gateway|manageFlockNetwork|fund_budget|prepare_budget|approve_reward|Super Admin|Review and sign in wallet/i);
  }
  for(const source of [landing,text]) {
    assert.match(source,/https:\/\/main\.opentill\.io\/Login\?flock=1/);
    assert.match(source,/24 hours/);
    assert.doesNotMatch(source,/separate operator session|\/FlockLogin/);
  }
  assert.match(text,/Sign out of openTILL/);
  assert.match(text,/Verified payout wallet/);
  for (const phrase of ['no second wallet signature', 'returns automatically', 'Temporary coverage',
    'Available for review', 'Approved to date', 'Pending payment', 'partial refund']) assert.ok(text.includes(phrase), phrase);
});

test('every audience can find the SMPF program, Flock, payout and transfer instructions',()=>{
  for(const [audience] of GUIDE_AUDIENCES){
    const articles=guideSections(sections,audience).flatMap(section=>section.content);
    const content=title=>articles.find(article=>article.title===title)?.content||'';
    const overview=content('How the SMPF program works');
    for(const label of ['Structured Merchant Participation Framework','Digital Utility Credit','https://cmd.opentill.io/',
      '[openTILL Flock](/flock)','native USDC','Loyalty points','Included Chips'])assert.ok(overview.includes(label),label);
    for(const title of ['Choose your account and keep your referral','Sign in with a wallet','Sign in as a merchant']){
      assert.ok(content(title).includes('https://main.opentill.io'),title);
    }
    assert.match(content('Link an SMPF wallet for rewards'),/Connect for Rewards.*ownership message/);
    assert.match(content('Check a signup offer'),/Deposited into your wallet.*View confirmed transfer/);
    assert.match(content('Send, receive and check transactions'),/Refresh history.*View on Solscan/);
  }
});

test('audience selection keeps shared wallet and advertising help while separating role workflows',()=>{
  for(const [audience] of GUIDE_AUDIENCES){
    const visible=guideSections(sections,audience);
    for(const id of ['advertising-with-duc','smpf-wallet-recovery','duc-dispenser'])assert.ok(visible.some(section=>section.id===id),audience+':'+id);
  }
  assert.ok(guideSections(sections,'merchant_admin').some(section=>section.id==='invoices-automatic-billing'));
  assert.ok(!guideSections(sections,'customer').some(section=>section.id==='pos-operations'));
  assert.ok(guideSections(sections,'customer').some(section=>section.id==='customer-guide'));
  assert.ok(guideSections(sections,'dealer_staff').some(section=>section.id==='ambassador-program-tools'));
  assert.ok(guideSections(sections,'builder').some(section=>section.id==='builders-chip-submissions'));
  assert.ok(guideSections(sections,'delivery').some(section=>section.id==='delivery-driver-workflows'));
  assert.equal(guideRole('super_admin'),'all');
});

test('search matches article text and section names without mutating complete content',()=>{
  const before=JSON.stringify(sections);
  assert.ok(searchGuide(sections,'  ADVERTISING WITH DUC ').some(section=>section.id==='advertising-with-duc'));
  assert.ok(searchGuide(sections,'SMPF').some(section=>section.id==='duc-dispenser'));
  assert.equal(searchGuide(sections,'no-such-guide-word-12345').length,0);
  assert.equal(searchGuide(sections,'').length,sections.length);
  assert.equal(JSON.stringify(sections),before);
});

test('merchant guide explains Social Scheduler simulation and capacity before live use',()=>{
  const matches=searchGuide(guideSections(sections,'merchant_owner'),'Social Scheduler');
  const article=matches.flatMap(section=>section.content).find(article=>article.title==='Social Scheduler');
  assert.ok(article,'Merchants need access to the scheduler instructions');
  assert.match(article.content,/Simulation/);
  assert.match(article.content,/do not publish to X, Facebook or Instagram/);
  assert.match(article.content,/500 saved posts or 4 MB/);
});

test('merchant guide distinguishes openTILL PAY setup and supported online readers from processor approval',()=>{
  const matches=searchGuide(guideSections(sections,'merchant_owner'),'openTILL PAY');
  const article=matches.flatMap(section=>section.content).find(article=>article.title==='openTILL PAY for eligible merchants');
  assert.ok(article,'Merchants need the openTILL PAY setup instructions');
  const fee=matches.flatMap(section=>section.content).find(article=>article.title==='Credit card surcharge with openTILL PAY');
  for(const term of ['Debit, prepaid','verified minimum','Customer approval','Turn off surcharge','partial refund'])assert.ok(fee?.content.includes(term));
  for(const text of ['Settings → openTILL PAY','Connect Stripe','Use openTILL PAY for POS & online checkout','BBPOS WisePOS E','Stripe Reader S700','Stripe Reader S710','Stripe Reader T600','No Chip purchase, mint, installation, renewal or DUC subscription is required'])assert.ok(article.content.includes(text),text);
  assert.match(article.content,/United States and other supported countries/);
  assert.match(article.content,/language appearing in the selector does not mean that Stripe has approved/);
  assert.doesNotMatch(article.content,/outside the United States|non-U.S. restriction/);
  assert.match(article.content,/Reader M2, WisePad 3.*not supported/);
  assert.match(article.content,/listing or successful account connection does not certify your physical setup/);
});

test('shared language guidance states setup, fallback and privacy limits without exposing operations',()=>{
  for(const [audience] of GUIDE_AUDIENCES){
    const article=guideSections(sections,audience).flatMap(section=>section.content).find(article=>article.title==='Choose your interface language');
    assert.ok(article,audience+': language guidance');
    assert.match(article.content,/not active until that setup is enabled/);
    assert.match(article.content,/original English text remains usable/);
    assert.match(article.content,/payment information are not sent/);
    assert.match(article.content,/does not change your legal business country/);
  }
  assert.doesNotMatch(markdown,/GOOGLE_TRANSLATE_API_KEY|OPENTILL_TRANSLATION_ENABLED/);
});

test('reader rejects failed-page HTML and incomplete or ambiguous guide structure',()=>{
  for(const invalid of ['<html>Service unavailable</html>','# openTILL User Guide\n## Empty','# openTILL User Guide\nUpdated 2026-11-25\n## Empty\n### Blank','# openTILL User Guide\nUpdated 2026-11-25\n## Repeated\n### Article\nText\n## Repeated\n### Other\nText','# openTILL User Guide\nUpdated 2026-11-25\n## Section\n### Repeated\nText\n### Repeated\nText'])assert.throws(()=>parsePublicGuide(invalid));
  assert.deepEqual(parsePublicGuide(markdown.replace(/\r?\n/g,'\r\n')),guide);
});

// Android uses a separate identity/storage area; login does not recover local wallet keys.
test('Android guide explains recovery, consent, export limits and conditional availability',()=>{
 const section=sections.find(item=>item.id==='getting-started');
 const article=section.content.find(item=>item.title==='Android app and wallet recovery');
 assert.ok(article);
 for (const label of ['Jupiter Mobile','Solflare','Other wallets (MWA)','Sign in with Jupiter QR','second device','default wallet']) assert.ok(article.content.includes(label),label);
 assert.match(markdown,/WalletConnect QR is for sign-in only/);
 assert.doesNotMatch(markdown,/choose \*\*Connect Solana mobile wallet \(MWA\)/i);
 assert.match(article.content,/separate local storage/);
 assert.match(article.content,/not copied automatically/);
 assert.match(article.content,/original recovery phrase or encrypted backup/);
 assert.match(article.content,/Solana dApp Store/);
 assert.match(article.content,/published openTILL listing/);
 assert.doesNotMatch(article.content,/listing is unpublished|Not yet available/);
 assert.match(article.content,/allow the app's camera prompt/);
 assert.match(article.content,/Microphone access is not requested/);
 assert.match(article.content,/16 MiB per file/);
 assert.match(article.content,/automatic return or completion is not guaranteed/);
 assert.match(article.content,/desktop Web Serial scale workflow is not Android support/);
});
