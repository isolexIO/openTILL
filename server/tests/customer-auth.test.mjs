import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCustomerIdentifier, publicCustomer } from '../customer-auth-routes.js';

test('customer identifiers accept formatted phones and normalized emails, reject malformed input', () => {
  assert.equal(normalizeCustomerIdentifier(' Alice@Example.COM '), 'alice@example.com');
  assert.equal(normalizeCustomerIdentifier('+1 (555) 123-4567'), '15551234567');
  for (const value of [null, {}, 1234567, '', '123', 'a1234567890', 'x@example', 'x'.repeat(255)]) assert.equal(normalizeCustomerIdentifier(value), null);
});
test('customer responses supply numeric dashboard values and exclude credentials and private fields', () => {
  const result = publicCustomer({ id: 'c1', name: 'Alice', duc_balance: '2.5', total_spent: '12', pin: '1234', pin_hash: 'hash', verification_code: 'code', internal_notes: 'private' });
  assert.equal(result.duc_balance, 2.5);
  assert.equal(result.total_spent, 12);
  assert.equal(result.loyalty_points, 0);
  for (const key of ['pin', 'pin_hash', 'verification_code', 'internal_notes']) assert.equal(key in result, false);
});
