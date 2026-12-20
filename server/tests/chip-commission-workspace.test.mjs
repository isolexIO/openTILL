import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {superAdminTabFromSearch} from '../../src/lib/superAdminInsights.js';
import {ambassadorWorkspaceState,ambassadorToolHref,filteredAmbassadorGroups} from '../../src/lib/ambassadorNavigation.js';
import {resolveGuide} from '../../src/components/support/quickGuideTopics.js';
const read=f=>readFileSync(new URL('../../'+f,import.meta.url),'utf8');
const routes=read('server/ambassador-stripe-routes.js');
function handler(action){
 const pos=routes.indexOf("router.post(prefix+'/"+action+"'");
 assert(pos>routes.indexOf('router.use(prefix,requireAuth,guard,throttle('));
 return routes.slice(pos,routes.indexOf('\n}));',pos));
}
test('Chip commissions have dedicated admin and ambassador destinations and retain old links',()=>{
 assert.equal(superAdminTabFromSearch('?tab=commissions&section=chips'),'chip-commissions');
 assert.equal(superAdminTabFromSearch('?tab=chip-commissions'),'chip-commissions');
 assert.equal(superAdminTabFromSearch('?tab=commissions'),'commissions');
 assert.equal(superAdminTabFromSearch('?tab=chips'),'chips');
 assert.equal(ambassadorWorkspaceState('?tab=chip-commissions').active,'chip-commissions');
 assert.equal(ambassadorToolHref('chip-commissions','?token=x'),'/DealerDashboard?tab=chip-commissions');
 assert.equal(filteredAmbassadorGroups('Chip commissions')[0].tools[0].id,'chip-commissions');
 for(const role of ['admin','ambassador'])assert.equal(resolveGuide(role,'chip-commissions'),'chip_earnings');
 assert.match(read('src/pages/DealerDashboard.jsx'),/'chip-commissions':<PayoutDashboard chipsOnly/);
 assert.match(read('src/pages/SuperAdmin.jsx'),/activeTab === 'chip-commissions'[\s\S]*?<ChipCommissionPayouts admin chipsOnly/);
});
test('Chip review uses an independent read and existing protected transfer flow',()=>{
 const admin=handler('admin-chips'),mine=handler('chip-status');
 assert.match(admin,/root\(req\);[\s\S]+rateSettings\(pool,req\)[\s\S]+WHERE kind='chip_commission' ORDER BY/);
 assert.doesNotMatch(admin,/payoutTerms|adminBonusOptions|paymentRows|funding_reference/);
 assert.match(mine,/owner\(req\)[\s\S]+currentChipRate\(pool,a.id\)[\s\S]+chipEarnings\(pool,a.id\)/);
 assert.doesNotMatch(mine,/req.body|payout_vault|ambassadors:|paymentRows|bonusSummary/);
 for(const name of ['status','admin']){
  assert.match(handler(name),/kind<>'chip_commission' ORDER BY created_at DESC LIMIT/);
  assert.doesNotMatch(handler(name),/chipEarnings|currentChipRate/);
 }
 const ui=read('src/components/payment/AmbassadorStripePanel.jsx');
 assert.match(ui,/chipsOnly&&data&&!recovery&&<ChipEarnings/);
 assert.match(ui,/!chipsOnly&&admin&&data&&!recovery&&<div[^>]+><h3[^>]+>Record reviewed USD earnings/);
 assert.match(ui,/!chipsOnly&&!admin&&data&&<MyGatewayTerms/);
 assert.match(ui,/usdc\/prepare/);
 assert.match(ui,/usdc\/submit/);
});
