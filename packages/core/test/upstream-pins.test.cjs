'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const fs = require('node:fs');

test('upstream API smoke tests target versions in the reviewed pnpm package list', () => {
  const root = path.resolve(__dirname, '../../..');
  const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
  const lock = read('patches/code-oss-dependencies/pnpm-lock.yaml');
  // Only match package keys, never override ranges, peer contexts or importer metadata.
  const packages = lock.split(/^packages:\s*$/m).at(-1).split(/^snapshots:/m)[0];
  const keys = new Set(Array.from(packages.matchAll(/^  ['"]?([^'"\s]+@\d+\.\d+\.\d+)['"]?:/gm), m => m[1]));
  for (const script of ['test-upstream-dependency-compat.cjs', 'test-upstream-remaining.cjs']) {
    const source = read('scripts/' + script);
    const calls = [...source.matchAll(/\binstalled\(\s*['"]([^'"]+)['"]\s*,\s*['"](\d+\.\d+\.\d+)['"]/g)];
    assert.ok(calls.length, 'No literal dependency contracts detected in ' + script);
    for (const [, name, version] of calls) {
      assert.ok(keys.has(name + '@' + version), script + ' expects an unlocked version of ' + name + '@' + version);
    }
  }
});
