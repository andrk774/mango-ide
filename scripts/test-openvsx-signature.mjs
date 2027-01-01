// Node 24, offline. Arguments are the path to the verifier next to Code-OSS's
// node_modules, and the two files from Open VSX esbenp.prettier-vscode 12.4.0.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const [source, pkg, signature] = process.argv.slice(2);
const { verifyOpenVsx } = await import(pathToFileURL(source));
const id = 'esbenp.prettier-vscode', version = '12.4.0';
const bytes = await readFile(pkg);
assert.equal(createHash('sha256').update(bytes).digest('hex'), 'fb730ea4306d09cdc0a3aaa9e9baae28058cc97a4fbfce8b056b377a0639a9fe');
assert.equal(await verifyOpenVsx(id, version, pkg, signature), true);
assert.equal(await verifyOpenVsx(id.toUpperCase(), version, pkg, signature), true);
assert.equal(await verifyOpenVsx('wrong.' + id, version, pkg, signature), false);
assert.equal(await verifyOpenVsx(id, '12.3.0', pkg, signature), false);
const root = await mkdtemp(join(tmpdir(), 'mango-vsix-check-'));
try {
  const invalid = join(root, 'invalid');
  assert.equal(await verifyOpenVsx(id, version, pkg, invalid), false);
  await writeFile(invalid, (await readFile(signature)).subarray(0, 8));
  assert.equal(await verifyOpenVsx(id, version, pkg, invalid), false);
  bytes[4096] ^= 1;
  await writeFile(invalid, bytes);
  assert.equal(await verifyOpenVsx(id, version, invalid, signature), false);
} finally {
  await rm(root, { recursive: true, force: true });
}
console.log('Open VSX signature checks passed (7/7)');
