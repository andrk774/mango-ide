'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { applicationRoot } = require('../../../scripts/check-package-components.cjs');

function temp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-layout-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function fixture(root, ...parts) {
  const target = path.join(root, ...parts);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'product.json'), '{}');
  return target;
}
test('accept the existing unpacked and direct resource layouts', t => {
  const root = temp(t);
  const expected = fixture(root, 'resources', 'app');
  assert.equal(applicationRoot(root), expected);
  assert.equal(applicationRoot(expected), expected);
});
test('resolve the macOS application bundle inside the distribution', t => {
  const root = temp(t);
  const expected = fixture(root, 'Mango IDE.app', 'Contents', 'Resources', 'app');
  assert.equal(applicationRoot(root), expected);
});
test('reject missing metadata and ambiguous macOS distributions', t => {
  const root = temp(t);
  assert.throws(() => applicationRoot(root), /Expected/);
  fixture(root, 'Mango IDE.app', 'Contents', 'Resources', 'app');
  fixture(root, 'Other.app', 'Contents', 'Resources', 'app');
  assert.throws(() => applicationRoot(root), /one macOS/);
});
test('reject a linked bundle instead of inspecting an unrelated directory', t => {
  const root = temp(t);
  const other = temp(t);
  fixture(other, 'Contents', 'Resources', 'app');
  fs.symlinkSync(other, path.join(root, 'Mango IDE.app'), 'junction');
  assert.throws(() => applicationRoot(root), /macOS/);
});
