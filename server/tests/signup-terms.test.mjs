import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signupRoles, defaultSignupTerms, termsHash, validateTermsDraft, termsForChallenge, saveTermsAcceptance, acceptanceStatement } from '../signup-terms.js';
import { walletProof } from '../../src/lib/walletProof.js';
import { walletSigningMessage } from '../signup-terms.js';
import nacl from 'tweetnacl';

test('each role has distinct terms and the hash binds role, title and exact content', () => {
  const hashes = new Set();
  for (const role of Object.keys(signupRoles)) {
    const terms = { role, ...defaultSignupTerms(role) };
    assert.ok(terms.title.includes(signupRoles[role])); assert.ok(terms.content.length > 1000);
    assert.ok(terms.content.length <= 8000); hashes.add(termsHash(terms));
    assert.notEqual(termsHash(terms), termsHash({ ...terms, content: terms.content + 'edited' }));
    assert.notEqual(termsHash(terms), termsHash({ ...terms, role: 'other' }));
  }
  assert.equal(hashes.size, 4);
  assert.throws(() => validateTermsDraft('super_admin', { title: 'x', content: 'y' }));
  assert.throws(() => validateTermsDraft('customer', { title: 'x', content: ' '.repeat(10) }));
  assert.throws(() => validateTermsDraft('customer', { title: 'x', content: 'x'.repeat(8001) }));
});

test('challenge requires explicit consent to the current role version and hash', async () => {
  const t = { role: 'builder', version: 'v1', ...defaultSignupTerms('builder') }; t.sha256 = termsHash(t);
  const db = { query: async () => [[t]] };
  for (const accepted of [undefined, {}, { accepted: false }]) await assert.rejects(termsForChallenge(db, 'builder', accepted), { status: 428 });
  await assert.rejects(termsForChallenge(db, 'builder', { accepted: true, version: 'old', sha256: t.sha256 }), { status: 409 });
  await assert.rejects(termsForChallenge(db, 'builder', { accepted: true, version: 'v1', sha256: 'wrong' }), { status: 409 });
  assert.deepEqual(await termsForChallenge(db, 'builder', { accepted: true, version: 'v1', sha256: t.sha256 }), {role:'builder',version:'v1',sha256:t.sha256});
});

test('short consent signs a unique request for the exact role, registration and version, including invitation activation', () => {
  const key = nacl.sign.keyPair();
  const context = {format:'consent-v1', purpose:'signup', origin:'https://example.test', wallet:'one',
    registration:{email:'private@example.test',name:'Private name'}, nonce:'first', expires:'tomorrow',
    agreement:acceptanceStatement, terms:{role:'customer',version:'v1',sha256:'first-hash'}};
  const signable = patch => walletSigningMessage(JSON.stringify({...context,...patch}));
  const message = signable({});
  assert.equal(message.split('\n')[0], 'I have read and agree with the terms, conditions and privacy policy.');
  assert.ok(message.length < 200);
  assert.doesNotMatch(message,/private|registration|first-hash/i);
  const bytes = text => new TextEncoder().encode(text);
  const signature = nacl.sign.detached(bytes(message), key.secretKey);
  for (const patch of [{nonce:'second'},{origin:'https://elsewhere.test'},{wallet:'two'},{expires:'later'},
    {purpose:'activate',activation_hash:'test'}, {registration:{name:'Changed'}},
    ...[{role:'builder'},{version:'v2'},{sha256:'changed'}].map(change=>({terms:{...context.terms,...change}}))]) {
    assert.equal(nacl.sign.detached.verify(bytes(signable(patch)), signature, key.publicKey), false);
  }
  const ordinary = JSON.stringify({purpose:'login',nonce:'ordinary'});
  assert.equal(walletSigningMessage(ordinary), ordinary);
});

test('receipt rejects missing, altered and wrong-role terms; stores issued version after publication changes', async () => {
  const terms = { role: 'customer', version: 'issued-v1', ...defaultSignupTerms('customer') }; terms.sha256 = termsHash(terms);
  const inserts = [], db = { query: async (sql, params) => { if (sql.startsWith('INSERT')) { inserts.push(params); return [{}]; } return [[terms]]; } };
  const snapshot = { terms, agreement: acceptanceStatement };
  await saveTermsAcceptance(db, { id: 'u', role: 'customer' }, { message: JSON.stringify(snapshot) }, 'wallet', [1], 'nonce');
  assert.equal(inserts[0][3], 'issued-v1'); assert.equal(inserts[0][6], JSON.stringify(snapshot));
  for (const bad of [{}, { ...snapshot, terms: { ...terms, role: 'builder' } }, { ...snapshot, terms: { ...terms, content: 'forged' } }, { ...snapshot, agreement: 'log in' }]) {
    await assert.rejects(saveTermsAcceptance(db, { id: 'u', role: 'customer' }, { message: JSON.stringify(bad) }, 'wallet', [1], 'nonce'), { status: 400 });
  }
  assert.equal(inserts.length, 1);
});

test('wallet challenge request includes consent while verification uses only signed nonce and proof', async () => {
  const acceptance = { accepted: true, version: 'v1', sha256: 'hash' }, calls = [];
  await walletProof(async (path, options) => {
    calls.push(JSON.parse(options.body));
    return path.endsWith('/challenge') ? { nonce: 'nonce', message: acceptanceStatement } : { success: true, user: { id: 'u' }, token: 'token' };
  }, { address: 'wallet', purpose: 'signup', registration: { role: 'builder' }, termsAcceptance: acceptance, signMessage: async bytes => { assert.equal(new TextDecoder().decode(bytes), acceptanceStatement); return new Uint8Array(64); } });
  assert.deepEqual(calls[0].terms_acceptance, acceptance);
  assert.deepEqual(Object.keys(calls[1]).sort(), ['address', 'nonce', 'signature']);
});

import {readFileSync} from 'node:fs';
import {initializeSignupTerms} from '../signup-terms.js';
import {solanaPayTerms,optionalServiceTerms,referralTerms,ambassadorTerms} from '../../shared/commerce-terms.js';
import {bonusTerms} from '../../shared/ambassador-bonus-terms.js';

test('role agreements and public terms share fee disclosures, commission rules and receipt protections',()=>{
  const page=readFileSync(new URL('../../src/pages/TermsOfService.jsx',import.meta.url),'utf8');
  assert.doesNotMatch(page,/No Subscription Plans or Platform Fees|does not offer subscription plans/);
  for(const item of ['solanaPayTerms.map','optionalServiceTerms','referralTerms','ambassadorTerms.map','id="solana-pay-fees"'])assert.ok(page.includes(item));
  for(const role of Object.keys(signupRoles)){
    const t=defaultSignupTerms(role);
    validateTermsDraft(role,t);
    for(const item of [...solanaPayTerms,optionalServiceTerms])assert.ok(t.content.includes(item));
    assert.equal(t.content.includes(referralTerms),role!=='builder');
    for(const item of ambassadorTerms)assert.equal(t.content.includes(item),role==='ambassador');
    assert.equal(t.content.endsWith(bonusTerms),role==='ambassador');
  }
});

test('standard agreements advance once, historical receipts and custom versions remain unchanged',async()=>{
  const versions=new Map(),current=new Map([['customer','initial-v2-customer'],['builder','custom'],['ambassador','initial-v3-ambassador']]);
  const db={async query(sql,params=[]){
    if(sql.startsWith('CREATE TABLE'))return;
    if(sql.startsWith('INSERT IGNORE INTO signup_terms_versions')){
      const [id,role,title,content,hash]=params;
      assert.equal(hash,termsHash({role,title,content}));
      if(!versions.has(id))versions.set(id,hash);
    }else if(sql.startsWith('INSERT IGNORE INTO signup_terms_current')){
      if(!current.has(params[0]))current.set(...params);
    }else if(sql.startsWith('UPDATE signup_terms_current SET version_id=? WHERE role=? AND version_id=?')){
      if(current.get(params[1])===params[2])current.set(params[1],params[0]);
    }else assert.fail('Unexpected write while publishing role terms');
  }};
  await initializeSignupTerms(db);await initializeSignupTerms(db);
  assert.equal(versions.size,4);
  assert.equal(current.get('builder'),'custom');
  for(const role of ['merchant_owner','customer','ambassador'])assert.equal(current.get(role),role==='ambassador'?'initial-v5-ambassador':'initial-v4-'+role);
});
