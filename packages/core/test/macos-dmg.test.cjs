'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { inspect, verify, create } = require('../../../scripts/macos-dmg.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-bundle-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const contents = path.join(root, 'Mango IDE.app', 'Contents');
  const resources = path.join(contents, 'Resources', 'app');
  fs.mkdirSync(resources, { recursive: true });
  fs.writeFileSync(path.join(resources, 'product.json'), JSON.stringify({
    applicationName: 'mango-ide', darwinBundleIdentifier: 'dev.mango.ide'
  }));
  fs.writeFileSync(path.join(contents, 'Info.plist'), 'test');
  fs.mkdirSync(path.join(contents, 'MacOS'));
  const executable = path.join(contents, 'MacOS', 'Mango IDE');
  fs.writeFileSync(executable, 'test', { mode: 0o755 });
  const fields = { CFBundleIdentifier: 'dev.mango.ide', CFBundleExecutable: 'Mango IDE' };
  const run = (tool, args) => {
    if (tool === 'plutil') return fields[args[1]];
    assert.equal(tool, 'lipo');
    assert.deepEqual(args, [executable, '-verify_arch', 'arm64']);
  };
  return { root, fields, run, resources };
}
test('disk image checks the product, bundle identifier and arm64 executable', t => {
  const { root, fields, run } = fixture(t);
  assert.equal(inspect(root, run), path.join(root, 'Mango IDE.app'));
  fields.CFBundleIdentifier = 'dev.other';
  assert.throws(() => inspect(root, run), /bundle identifier/);
});
test('reject an invalid executable path or an architecture mismatch', t => {
  const { root, fields, run } = fixture(t);
  fields.CFBundleExecutable = '../outside';
  assert.throws(() => inspect(root, run), /executable name/);
  fields.CFBundleExecutable = 'Mango IDE';
  assert.throws(() => inspect(root, (tool, args) => {
    if (tool === 'lipo') throw Error('architecture mismatch');
    return run(tool, args);
  }), /architecture mismatch/);
});
test('inspection failure detaches a read-only mount and cleans up the empty mountpoint', () => {
  const steps = [];
  let mount;
  assert.throws(() => verify('test.dmg', (tool, args) => {
    assert.equal(tool, 'hdiutil');
    steps.push(args[0]);
    if (args[0] === 'attach') {
      assert.ok(args.includes('-readonly'));
      mount = args[args.indexOf('-mountpoint') + 1];
    }
    if (args[0] === 'detach') assert.equal(args[1], mount);
  }), /one macOS/);
  assert.deepEqual(steps, ['verify', 'attach', 'detach']);
  assert.equal(fs.existsSync(mount), false);
});
test('check the actual runner architecture on Apple Silicon and refuse packaging elsewhere', () => {
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    require('../../../scripts/macos-dmg.cjs').checkArchitecture(process.execPath);
  } else {
    assert.throws(() => create('.', 'unused.dmg'), /Apple Silicon/);
  }
});
test('reject a mismatched search archive before extracting or executing it', t => {
  const { root } = fixture(t);
  const file = path.join(root, 'unknown.tar.gz');
  fs.writeFileSync(file, Buffer.alloc(1851046));
  assert.throws(() => require('../../../scripts/build-ripgrep-macos.cjs').checkArchive(file), /Unexpected macOS ripgrep archive/);
});

test('macOS OSS distribution rejects release-channel metadata and stale compile caches', t => {
  const { root, resources, run } = fixture(t);
  const file = path.join(resources, 'product.json');
  const product = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...product, quality: 'dev' }));
  assert.throws(() => inspect(root, run), /OSS bundle/);
  fs.writeFileSync(file, JSON.stringify(product));
  fs.mkdirSync(path.join(resources, 'node-compile-cache', 'main'), { recursive: true });
  assert.throws(() => inspect(root, run), /compile cache/);
});
