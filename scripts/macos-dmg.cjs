'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { applicationRoot } = require('./check-package-components.cjs');

const bundle = 'Mango IDE.app';

function native(tool, args) {
  return execFileSync('/usr/bin/' + tool, args, { encoding: 'utf8', timeout: 600000 }).trim();
}

function checkArchitecture(executable, run = native) {
  // Apple lipo consumes every argument after -verify_arch as an architecture.
  run('lipo', [executable, '-verify_arch', 'arm64']);
}

function inspect(root, run = native) {
  const app = path.join(root, bundle);
  const contents = path.join(app, 'Contents');
  const resources = applicationRoot(root);
  if (resources !== path.join(contents, 'Resources', 'app')) throw Error('Unexpected Mango bundle layout');
  const product = JSON.parse(fs.readFileSync(path.join(resources, 'product.json'), 'utf8'));
  if (product.applicationName !== 'mango-ide' || product.darwinBundleIdentifier !== 'dev.mango.ide') {
    throw Error('Unexpected Mango product identity');
  }
  const cache = path.join(resources, 'node-compile-cache');
  if (product.quality || (fs.existsSync(cache) && (!fs.lstatSync(cache).isDirectory() || fs.readdirSync(cache).length))) {
    throw Error('Expected an OSS bundle without a pre-generated Node compile cache');
  }
  const plist = path.join(contents, 'Info.plist');
  if (!fs.lstatSync(plist).isFile()) throw Error('Expected a bundle plist');
  const value = key => run('plutil', ['-extract', key, 'raw', '-o', '-', plist]);
  if (value('CFBundleIdentifier') !== product.darwinBundleIdentifier) throw Error('Unexpected bundle identifier');
  const filename = value('CFBundleExecutable');
  if (!filename || /[\\/\0]/.test(filename) || filename === '.' || filename === '..') throw Error('Invalid executable name');
  const bin = path.join(contents, 'MacOS');
  const executable = path.join(bin, filename);
  if (!fs.lstatSync(bin).isDirectory() || !fs.lstatSync(executable).isFile()) throw Error('Expected a regular executable');
  fs.accessSync(executable, fs.constants.X_OK);
  checkArchitecture(executable, run);
  return app;
}

function verify(image, run = native) {
  run('hdiutil', ['verify', image]);
  const mount = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-volume-'));
  try {
    run('hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, image]);
    try {
      inspect(mount, run);
      if (fs.readlinkSync(path.join(mount, 'Applications')) !== '/Applications') {
        throw Error('Unexpected Applications shortcut');
      }
    } finally {
      run('hdiutil', ['detach', mount]);
    }
  } finally {
    // Never recursively remove a mount point, even if detach failed.
    if (fs.existsSync(mount) && fs.readdirSync(mount).length === 0) fs.rmdirSync(mount);
  }
}

function create(root, image) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Requires Apple Silicon macOS');
  const source = inspect(root);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-installer-'));
  try {
    native('ditto', [source, path.join(stage, bundle)]);
    fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
    native('hdiutil', ['create', '-volname', 'Mango IDE', '-srcfolder', stage, '-format', 'UDZO', image]);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  verify(image);
  console.log('Verified read-only Mango IDE disk image, arm64 executable and Applications shortcut.');
}
module.exports = { create, inspect, verify, checkArchitecture };
