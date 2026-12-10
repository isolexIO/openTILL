'use strict';

const { Buffer } = require('buffer');

// Solana layouts use 8/16/24/32 bytes. Bound general callers as well so neither
// decoding nor allocation can be driven by an unbounded width/buffer.
const MAX_BYTES = 4096;

function checkBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) throw new TypeError('Expected a Buffer');
  if (buffer.length > MAX_BYTES) throw new RangeError('Unsigned integer buffer exceeds 4096 bytes');
}

function checkValue(value, width) {
  if (typeof value !== 'bigint') throw new TypeError('Expected a BigInt');
  if (!Number.isSafeInteger(width) || width < 0 || width > MAX_BYTES) {
    throw new RangeError('Unsigned integer width must be an integer from 0 to 4096');
  }
  if (value < 0n || (value >> BigInt(width * 8)) !== 0n) {
    throw new RangeError('Unsigned integer does not fit the requested width');
  }
}

function toBigIntBE(buffer) {
  checkBuffer(buffer);
  return buffer.length === 0 ? 0n : BigInt('0x' + buffer.toString('hex'));
}

function toBigIntLE(buffer) {
  checkBuffer(buffer);
  if (buffer.length === 0) return 0n;
  // Copy before reversing: decoding must never mutate a transaction/account.
  return BigInt('0x' + Buffer.from(buffer).reverse().toString('hex'));
}

function toBufferBE(value, width) {
  checkValue(value, width);
  if (width === 0) return Buffer.alloc(0);
  return Buffer.from(value.toString(16).padStart(width * 2, '0'), 'hex');
}

function toBufferLE(value, width) {
  return toBufferBE(value, width).reverse();
}

exports.toBigIntLE = toBigIntLE;
exports.toBigIntBE = toBigIntBE;
exports.toBufferLE = toBufferLE;
exports.toBufferBE = toBufferBE;
