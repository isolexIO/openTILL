import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import {encryptWallet, verifyBackupFile} from '../../src/lib/smpfCrypto.js';
import {backupJSON, downloadBackup} from '../../src/lib/smpfDeviceTransfer.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const pair = nacl.sign.keyPair();
const address = bs58.encode(pair.publicKey);
const password = 'disposable-test-only';
const backup = await encryptWallet(pair.secretKey, password, address);
pair.secretKey.fill(0);

function android() {
  const messages = [];
  const root = {
    location: {origin: 'https://main.opentill.io'},
    navigator: {userAgent: 'Android Solana Mobile Web Shell openTILLWalletSelector/1'},
    OpenTillNative: {postMessage: msg => messages.push(JSON.parse(msg))},
    fetch: () => assert.fail('Do not fetch wallet files'),
    URL: {createObjectURL: () => assert.fail('No temporary URL on Android')},
  };
  root.top = root;
  return {root, messages};
}

test('Android save request carries only the encrypted JSON and restores the original wallet', async () => {
  const {root, messages} = android();
  const imported = {...backup, mnemonic: 'excluded', password, extra: 'x'.repeat(70000), secretKey: 'excluded'};
  downloadBackup(imported, address, root);
  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.deepEqual(Object.keys(message).sort(), ['action','data','mime','name']);
  assert.equal(message.action, 'download');
  assert.equal(message.mime, 'application/json');
  assert.equal(message.name, 'opentill-smpf-wallet-' + address.slice(0, 8) + '.json');
  assert.match(message.data, /^[a-zA-Z0-9+/]+=*$/);
  const bytes = Buffer.from(message.data, 'base64');
  assert.ok(bytes.length > 0 && bytes.length < 65536);
  assert.deepEqual(JSON.parse(bytes.toString('utf8')), backup);
  const restored = await verifyBackupFile(bytes.toString('utf8'), password);
  assert.equal(restored.address, address);
  restored.secretKey.fill(0);
  await assert.rejects(verifyBackupFile(bytes.toString('utf8'), 'incorrect'));
  // The document picker can be cancelled. A fresh tap reuses the identical encrypted backup.
  downloadBackup(imported, address, root);
  assert.deepEqual(messages, [message, message]);
});

test('Android blocks untrusted frames and missing or failing bridges without another download attempt', () => {
  for (const change of [
    r => {r.top = {};}, r => {r.location.origin += '.invalid';}, r => {delete r.OpenTillNative;},
    r => {r.OpenTillNative.postMessage = () => {throw new Error('bridge error');};},
  ]) {
    const {root, messages} = android();
    change(root);
    assert.throws(() => downloadBackup(backup, address, root), /openTILL app window|Android file picker/);
    assert.equal(messages.length, 0);
  }
});

test('older app shells use the Android file picker and preserve legacy encryption parameters', () => {
  const {root, messages} = android();
  root.navigator.userAgent = 'Android Solana Mobile Web Shell';
  const older = {...backup, iterations: 1000};
  delete older.kdf;
  delete older.createdAt;
  downloadBackup(older, address, root);
  const json = JSON.parse(Buffer.from(messages[0].data, 'base64'));
  assert.deepEqual(json, {...older, kdf:'PBKDF2-SHA256'});
});

test('invalid and oversized envelopes never reach Android', () => {
  const {root, messages} = android();
  for (const body of [null, {secretKey:'never-export'}, {...backup, version:2}, {...backup, ciphertext:'x'.repeat(16385)},
    {...backup, salt:'x'.repeat(16384), iv:'x'.repeat(16384), ciphertext:'😀'.repeat(8192)}]) {
    assert.throws(() => downloadBackup(body, address, root));
  }
  assert.equal(messages.length, 0);
});

test('regular mobile browsers keep a working JSON download and defer object URL cleanup', async () => {
  const {root, messages} = android();
  root.navigator.userAgent = 'Android Chrome';
  let blob, cleanup;
  const events = [];
  const anchor = {click: () => events.push('click'), remove: () => events.push('remove')};
  root.document = {createElement: () => anchor, body: {appendChild: () => events.push('append')}};
  root.URL = {createObjectURL: b => {blob = b; return 'blob:local';}, revokeObjectURL: url => events.push(url)};
  root.setTimeout = (fn, ms) => {assert.ok(ms >= 10000); cleanup = fn;};
  downloadBackup(backup, address, root);
  assert.equal(messages.length, 0);
  assert.equal(blob.type, 'application/json');
  assert.equal(await blob.text(), backupJSON(backup));
  assert.match(anchor.download, /\.json$/);
  assert.deepEqual(events, ['append','click','remove']);
  cleanup();
  assert.equal(events.at(-1), 'blob:local');
});

test('both wallet screens use a fresh download tap and keep verification separate from saving', () => {
  const source = name => readFileSync(new URL('../../src/components/smpf/' + name + '.jsx', import.meta.url), 'utf8');
  for (const name of ['WalletTransferPanel','LegacyBackupScreen']) {
    const ui = source(name);
    assert.match(ui, /downloadBackup\(/);
    assert.match(ui, /Download backup file/);
    assert.doesNotMatch(ui, /createObjectURL|Backup saved\./);
  }
  assert.match(source('LegacyBackupScreen'), /prepared && verified && acknowledged/);
  assert.match(source('WalletTransferPanel'), /selected\.text\(\)!==backupJSON\(backup\)/);
});
