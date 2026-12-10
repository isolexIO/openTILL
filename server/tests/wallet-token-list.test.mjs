import test from 'node:test';
import assert from 'node:assert/strict';
import {walletTokenRows,validTokenMints,tokenDisplayAmount} from '../../shared/wallet-token-list.js';
import {SUPPORTED_SOLANA_TOKENS} from '../../shared/supported-solana-tokens.js';

const reactr='21A8b4oQKyDGMShAjX8ZYDqp16NXMJagTKRUEgEejcgK';
const vin='DkorbGQdBUBcwFbXejktt3gxgBsM4YDENb5xoQzYC5xg';
const program='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
test('admin-featured tokens appear at zero only after a complete account lookup',()=>{
  const rows=walletTokenRows({featured:[reactr,vin],complete:true});
  for(const mint of [reactr,vin])assert.deepEqual(rows.find(t=>t.mint===mint),{mint,decimals:6,amount:0,program:null,featured:true,custom:false});
});
test('failed account lookup leaves featured and locally added balances unavailable',()=>{
  const rows=walletTokenRows({featured:[reactr],custom:[vin],complete:false});
  assert.ok(rows.every(t=>t.amount===null));
  assert.equal(rows.find(t=>t.mint===vin).custom,true);
});
test('held tokens aggregate accounts without duplicate configured rows',()=>{
  const rows=walletTokenRows({owned:[{mint:reactr,amount:2,decimals:9,program},{mint:reactr,amount:3,decimals:9,program}],featured:[reactr],custom:[reactr],complete:true});
  const matches=rows.filter(t=>t.mint===reactr);
  assert.equal(matches.length,1);assert.equal(matches[0].amount,5);assert.equal(matches[0].decimals,9);assert.equal(matches[0].featured,true);assert.equal(matches[0].custom,true);
});
test('all manually added watch-list tokens share normal metadata-capable rows',()=>{
  const row=walletTokenRows({custom:[vin],complete:true}).find(t=>t.mint===vin);
  assert.equal(row.mint,vin);assert.equal(row.custom,true);assert.equal(row.amount,0);
});
test('mainnet known tokens are not added on other networks',()=>{
  assert.equal(walletTokenRows({network:'devnet',complete:true}).length,0);
  assert.deepEqual(walletTokenRows({network:'testnet',featured:[vin]}).map(t=>t.mint),[vin]);
});
test('invalid and duplicate saved mint entries are ignored',()=>{
  assert.deepEqual(validTokenMints([reactr,` ${reactr} `,'bad',null,{},'javascript:bad']),[reactr]);
  assert.deepEqual(validTokenMints('not-an-array'),[]);
});
test('known supported assets have local token artwork',()=>{
  for(const token of SUPPORTED_SOLANA_TOKENS)assert.match(token.image,/^\/tokens\/[a-z]+\.png$/);
});
test('missing or invalid amounts remain unknown through account aggregation',()=>{
  for(const amount of [null,undefined,'',NaN,Infinity,-1,'bad'])assert.equal(tokenDisplayAmount(amount),null);
  assert.equal(tokenDisplayAmount('0'),0);
  for(const first of [null,2]){
    const row=walletTokenRows({owned:[{mint:reactr,amount:first,program},{mint:reactr,amount:null,program}],complete:true}).find(t=>t.mint===reactr);
    assert.equal(row.amount,null);
  }
});


test('verified collectible mints do not reappear as featured or custom token rows',()=>{
  const rows=walletTokenRows({
    owned:[{mint:vin,amount:1,decimals:0},{mint:reactr,amount:1,decimals:0}],
    collectibleMints:[vin],featured:[vin],custom:[vin],complete:true,
  });
  assert.ok(!rows.some(row=>row.mint===vin));
  assert.equal(rows.find(row=>row.mint===reactr)?.amount,1);
});
