'use strict';
const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const artifact = Object.freeze({
  packageVersion: '1.17.1',
  file: 'ripgrep-v15.0.1-aarch64-apple-darwin.tar.gz',
  size: 1851046,
  sha256: '2fa16464fd8638588a67c7fc172d3c4b57fbdc65dff366e10b0b0e90734628a6',
  binarySha256: '6ef40346bf31fcce79d9614c7745c198542925a0c7d4911e1ffe794c53392ac1'
});
const url = 'https://github.com/microsoft/ripgrep-prebuilt/releases/download/v15.0.1/' + artifact.file;
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function checkArchive(file) {
  if (fs.statSync(file).size !== artifact.size || digest(fs.readFileSync(file)) !== artifact.sha256) {
    throw Error('Unexpected macOS ripgrep archive');
  }
  const options = { maxBuffer: 8 * 1024 * 1024 };
  if (cp.execFileSync('tar', ['-tzf', file], options).toString().trim() !== 'rg' ||
      digest(cp.execFileSync('tar', ['-xOzf', file, 'rg'], options)) !== artifact.binarySha256) {
    throw Error('Unexpected macOS ripgrep contents');
  }
}

// The pinned legacy postinstall otherwise queries the rate-limited releases API.
// Give just this install a private, pre-populated copy of its standard cache.
function withCache(install) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-rg-'));
  try {
    const cache = path.join(temp, 'vscode-ripgrep-cache-' + artifact.packageVersion);
    fs.mkdirSync(cache);
    const file = path.join(cache, artifact.file);
    cp.execFileSync('curl', ['-q', '--fail', '--location', '--proto', '=https', '--retry', '2',
      '--max-time', '180', '--output', file, url], { stdio: 'inherit' });
    checkArchive(file);
    install(temp);
  } finally {
    fs.rmSync(temp, { force: true, recursive: true });
  }
}

function validate(source) {
  const binary = path.join(source, 'node_modules/@vscode/ripgrep-universal/bin/darwin-arm64/rg');
  if (digest(fs.readFileSync(binary)) !== artifact.binarySha256) throw Error('Unexpected editor search binary');
  const version = cp.execFileSync(binary, ['--version'], { encoding: 'utf8' }).split('\n')[0];
  if (!version.startsWith('ripgrep 15.0.')) throw Error('Unexpected macOS ripgrep version');
  const evidence = path.resolve(__dirname, '../evidence');
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(evidence, 'macos-ripgrep-artifact.json'),
    JSON.stringify({ ...artifact, url, version }, null, 2) + '\n');
}
module.exports = { checkArchive, withCache, validate };
