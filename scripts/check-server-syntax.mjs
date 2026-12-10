import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : /\.(?:js|mjs|cjs)$/.test(entry.name) ? [full] : [];
  });
}
let failed = false;
const sources = files(path.join(root, 'server'));
for (const file of sources) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', timeout: 10000 });
  if (result.status !== 0) {
    failed = true;
    console.error(`FAIL ${path.relative(root, file)}`);
    console.error(result.stderr || result.error?.message || 'Syntax check failed');
  }
}
console.log(`Checked ${sources.length} server files`);
if (failed) process.exitCode = 1;
