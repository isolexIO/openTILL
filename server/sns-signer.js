import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Keypair} from '@solana/web3.js';
import {fail} from './workflow-store.js';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inside = (parent, child) => {
  const relative = path.relative(parent, child);
  return !relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
};

// This is a private server setting, never a path accepted from an HTTP request.
// Use a dedicated, unfunded authority; registration fees are paid by each user.
export function loadSNSSigner({file = process.env.SNS_SIGNER_FILE, appRoot = APP_ROOT} = {}) {
  if (!file) throw fail(503, 'Automatic SNS registration needs its dedicated signer configured.', 'SNS_SIGNER_NOT_CONFIGURED');
  let descriptor, secret;
  try {
    if (!path.isAbsolute(file)) throw new Error('unsafe');
    const stat = fs.lstatSync(file);
    const actual = fs.realpathSync(file);
    const root = fs.realpathSync(appRoot);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || inside(root, actual)) throw new Error('unsafe');
    descriptor = fs.openSync(actual, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size < 100 || opened.size > 4096) throw new Error('unsafe');
    if (process.platform !== 'win32' && ((opened.mode & 0o077) !== 0 || (process.getuid && opened.uid !== process.getuid()))) throw new Error('unsafe');
    const values = JSON.parse(fs.readFileSync(descriptor, 'utf8'));
    if (!Array.isArray(values) || values.length !== 64 || values.some(v => !Number.isInteger(v) || v < 0 || v > 255)) throw new Error('invalid');
    secret = Uint8Array.from(values);
    values.fill(0);
    return Keypair.fromSecretKey(secret.slice());
  } catch {
    // Do not propagate filesystem paths, parse errors, or secret material.
    throw fail(503, 'The SNS signer must be a valid private server key file outside the application directory.', 'SNS_SIGNER_INVALID');
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    secret?.fill(0);
  }
}
