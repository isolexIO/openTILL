import test from 'node:test';
import assert from 'node:assert/strict';
import {AMBASSADOR_TOOLS,ambassadorToolFromSearch,ambassadorToolHref,filteredAmbassadorGroups,ambassadorWorkspaceState,ambassadorWorkspaceReducer} from '../../src/lib/ambassadorNavigation.js';
test('dashboard opens the tile overview while existing tool links remain valid',()=>{
 assert.equal(ambassadorToolFromSearch(''),'overview');assert.equal(ambassadorToolFromSearch('?tab=bogus'),'overview');
 for(const tool of AMBASSADOR_TOOLS.filter(t=>!t.href))assert.equal(ambassadorToolFromSearch('?tab='+tool.id),tool.id);
 assert.equal(ambassadorToolFromSearch('?tab=settings'),'settings');
});
test('tool links retain selected admin profile without forwarding secrets or phone route parameters',()=>{
 const source='?dealer_id=amb-123&token=secret&miningRoute=private&tab=training';
 assert.equal(ambassadorToolHref('shift4',source),'/DealerDashboard?tab=shift4&dealer_id=amb-123');
 assert.equal(ambassadorToolHref('overview',source),'/DealerDashboard?dealer_id=amb-123');
 assert.equal(ambassadorToolHref('unknown',source),'/DealerDashboard?dealer_id=amb-123');
 assert.equal(ambassadorToolHref('devices',source),'/DealerDashboard?tab=devices&dealer_id=amb-123');
 assert.equal(ambassadorToolHref('wallet',source),'/SMPFWallet');
 assert.equal(ambassadorToolHref('training','?dealer_id=https://bad.test'),'/DealerDashboard?tab=training');
});
test('opening and revisiting tools keeps a single ordered set of in-page workspaces',()=>{
 let state=ambassadorWorkspaceState('?tab=shift4');
 assert.deepEqual(state,{active:'shift4',open:['overview','shift4']});
 state=ambassadorWorkspaceReducer(state,{type:'open',id:'leads'});
 state=ambassadorWorkspaceReducer(state,{type:'open',id:'shift4'});
 assert.deepEqual(state,{active:'shift4',open:['overview','shift4','leads']});
 assert.equal(ambassadorWorkspaceReducer(state,{type:'open',id:'https://evil.example'}),state);
 assert.deepEqual(ambassadorWorkspaceState('?tab=unknown'),{active:'overview',open:['overview']});
});
test('closing tabs selects an existing neighbour and always keeps the overview',()=>{
 let state={active:'leads',open:['overview','shift4','leads','devices']};
 state=ambassadorWorkspaceReducer(state,{type:'close',id:'devices'});
 assert.equal(state.active,'leads');
 state=ambassadorWorkspaceReducer(state,{type:'close',id:'leads'});
 assert.deepEqual(state,{active:'shift4',open:['overview','shift4']});
 state=ambassadorWorkspaceReducer(state,{type:'close',id:'shift4'});
 assert.deepEqual(state,{active:'overview',open:['overview']});
 assert.equal(ambassadorWorkspaceReducer(state,{type:'close',id:'overview'}),state);
 assert.equal(ambassadorWorkspaceReducer(state,{type:'close',id:'devices'}),state);
});
test('tool search and categories preserve stable unique destinations',()=>{
 assert.equal(new Set(AMBASSADOR_TOOLS.map(t=>t.id)).size,AMBASSADOR_TOOLS.length);
 assert.equal(filteredAmbassadorGroups('MSP').flatMap(g=>g.tools).some(t=>t.id==='msp-guide'),true);
 assert.equal(filteredAmbassadorGroups('North','processing')[0].tools[0].id,'north-residuals');
 assert.equal(filteredAmbassadorGroups('North','business').length,0);
 assert.equal(filteredAmbassadorGroups('  prospect  ').flatMap(g=>g.tools).some(t=>t.id==='mining'),true);
});

test('wallet uses its own full-screen destination and never opens a dashboard workspace',()=>{
 const wallet=AMBASSADOR_TOOLS.find(tool=>tool.id==='wallet');
 assert.equal(wallet.href,'/SMPFWallet');
 const state=ambassadorWorkspaceState('');
 assert.equal(ambassadorWorkspaceReducer(state,{type:'open',id:'wallet'}),state);
 assert.equal(ambassadorToolHref('wallet','?dealer_id=someone-else&token=secret'),'/SMPFWallet');
});
