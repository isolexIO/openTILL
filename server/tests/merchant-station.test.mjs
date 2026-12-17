import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformSync} from 'esbuild';
import {selectMerchantStation} from '../../src/lib/merchantStation.js';

const owner = {id: 'owner', merchant_id: 'store', role: 'merchant_owner', status: 'active'};
const shop = {id: 'store', status: 'active'};
const station = {merchant_id: shop.id, id: 'register', station_id: 'front', name: 'Main Station', is_active: true};
const second = {...station, id: 'another', station_id: 'back'};
const foreign = {...station, id: 'foreign', station_id: 'outside', merchant_id: 'other'};
const closed = {...station, id: 'closed', station_id: 'disabled', is_active: false};
const records = [station, closed, foreign];

test('only one active local station can be auto-selected, including after a legacy placeholder', () => {
  for (const saved of [undefined, 'STATION-1700000000000']) {
    assert.equal(selectMerchantStation(records, shop.id, '', saved), station);
    assert.equal(selectMerchantStation([...records, second], shop.id, '', saved), null);
  }
  assert.equal(selectMerchantStation([closed, foreign], shop.id), null);
  assert.equal(selectMerchantStation([station, second], shop.id, '', 'back'), second);
});

test('station links resolve exact IDs or aliases and never guess on ambiguous, disabled or foreign links', () => {
  for (const link of ['register','front']) assert.equal(selectMerchantStation([...records, second], shop.id, link, 'back'), station);
  for (const link of ['unknown', 'closed', 'disabled', 'foreign', 'outside', 'STATION-1700000000000']) {
    assert.equal(selectMerchantStation(records, shop.id, link, 'front'), null);
  }
  assert.equal(selectMerchantStation([station, {...second, station_id: station.id}], shop.id, station.id), null);
});

const {code} = transformSync(readFileSync(new URL('../../src/lib/posInit.js', import.meta.url), 'utf8'), {format: 'cjs'});
async function initialize({rows = [], user = owner, search = '', merchant = shop, employees = []} = {}) {
  const module = {exports: {}}, out = {reads: []};
  const posopenTILL = {
    auth: {me: async () => user, updateMe: async () => { out.wrote = true; }, redirectToLogin: href => { out.login = href; }},
    entities: {
      Merchant: {filter: async ({id}) => {out.merchant = id; return [merchant];}},
      Station: {filter: async ({merchant_id}) => {
        out.reads.push(merchant_id);
        if (rows instanceof Error) throw rows;
        return rows;
      }},
    },
  };
  const imports = {
    '@/lib/posClient': {posopenTILL}, '@/utils': {createPageUrl: page => '/' + page},
    '../../shared/currency.js': {merchantCurrency: () => 'USD'}, './merchantStation.js': {selectMerchantStation},
    './stripeMerchantClient.js': {stripeMerchantRequest: async (path, body) => {
      out.statusFor = body.merchant_id;
      return {success: path === 'pos/pin/status', employees};
    }},
  };
  const storage = new Map([['pinLoggedInUser', JSON.stringify({...owner, merchant_id: foreign.merchant_id})]]);
  runInNewContext(code, {
    module, require: id => imports[id], URL, URLSearchParams, window: {location: {search, origin: 'https://example.invalid'}},
    localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)},
    alert: message => {out.alert = message;},
  });
  out.step = await module.exports.initPOSSession({
    setInitError: value => {out.error = value;}, setStationId: id => {out.station = id;},
    setSettings: value => {out.settings = value;}, setStationName: value => {out.name = value;},
  });
  return out;
}

test('a new merchant gets explicit setup without a fabricated station or profile writes', async () => {
  for (const rows of [[], [closed], [station, second]]) {
    const out = await initialize({rows});
    assert.equal(out.step.stationSetup, shop);
    assert.equal(out.step.owner, true);
    assert.equal(out.settings, undefined);
    assert.equal(out.wrote, undefined);
    assert.deepEqual(out.reads, [shop.id]);
  }
  const staff = await initialize({user:{...owner,role:'cashier'}});
  assert.equal(staff.step.owner, false);
});

test('the real register receives the database ID and business from the signed-in merchant', async () => {
  const out = await initialize({rows: records, search:'?merchant_id=store&station_id=front'});
  assert.equal(out.merchant, shop.id);
  assert.equal(out.settings.merchant_id, shop.id);
  assert.equal(out.station, station.id);
  assert.equal(out.name, station.name);
  assert.equal(out.settings.station_id, station.id);
  assert.equal(out.wrote, undefined);
});

test('interrupted owner setup resumes until a cashier can unlock the register', async () => {
  const out = await initialize({rows: records});
  assert.equal(out.step.stationSetup, shop);
  assert.equal(out.statusFor, shop.id);
  assert.equal(out.station, undefined);
  const ready = await initialize({rows: records, employees:[{has_pin:true,can_authorize_stripe:true}]});
  assert.equal(ready.station, station.id);
  const staff = await initialize({rows: records, user:{...owner,role:'merchant_manager'}});
  assert.equal(staff.statusFor, undefined);
  assert.equal(staff.station, station.id);
});

test('a stale cached account cannot replace login or redirect to a different business', async () => {
  const loggedOut = await initialize({user:null, search:'?station_id=front&other=unrelated'});
  assert.equal(loggedOut.login, '/POS?station_id=front');
  assert.equal(loggedOut.merchant, undefined);
  const other = await initialize({merchant:{...shop, id:'other'}});
  assert.match(other.error, /verify the business/);
  assert.deepEqual(other.reads, []);
});

test('a mismatched business, failed lookup or stale station never opens another register', async () => {
  const wrong = await initialize({rows: records, search: '?merchant_id=other&station_id=outside'});
  assert.equal(wrong.merchant, shop.id);
  assert.match(wrong.error, /signed-in business/);
  assert.deepEqual(wrong.reads, []);
  const failed = await initialize({rows: new Error('unavailable')});
  assert.match(failed.error, /check.*stations/);
  const stale = await initialize({rows: records, search:'?station_id=foreign'});
  assert.equal(stale.step.stationSetup, shop);
  for (const out of [wrong, failed, stale]) assert.equal(out.station, undefined);
});
