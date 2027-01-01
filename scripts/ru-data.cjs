'use strict';

// Offline build input. Never load executables, manifests or scripts from a VSIX.
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');

const root = join(__dirname, '..');
const ru = join(root, 'resources', 'ru');

function verify(data, expected, label) {
  if (createHash('sha256').update(data).digest('hex') !== expected) {
    throw new Error('Unexpected Russian ' + label + ' SHA-256');
  }
}

function readRuData() {
  const raw = gunzipSync(readFileSync(join(ru, 'ru.json.gz')), { maxOutputLength: 8 * 1024 * 1024 });
  verify(raw, 'cc34a5a0d91fb6683efd2b8984167ac653dcef4321fb88ee3b647f1d78a88509', 'catalog');
  const { version, core, extensions } = JSON.parse(raw.toString('utf8'));
  if (version !== JSON.parse(readFileSync(join(root, 'upstream.lock.json'), 'utf8')).version) {
    throw new Error('Russian catalog does not match the pinned Code-OSS version');
  }
  const license = readFileSync(join(ru, 'LICENSE.md'), 'utf8').replace(/\r\n/g, '\n');
  verify(license, 'd8428ce0697ff754457dbebb25ff82da1a7f95b281f4fef4cc0cd2fa4586a144', 'license');
  return { core, extensions, license };
}

module.exports = { readRuData };

if (require.main === module) {
  const { core, extensions } = readRuData();
  const count = Object.values(core).reduce((sum, strings) => sum + Object.keys(strings).length, 0);
  console.log('Verified Russian catalog,', count, 'editor strings and', Object.keys(extensions).length, 'extensions');
}
