'use strict';
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), os = require('node:os');

function configuration(env = process.env, platform = process.platform) {
  if (!env.MANGO_SIGN_WINDOWS || env.MANGO_SIGN_WINDOWS === '0') return { enabled: false };
  if (env.MANGO_SIGN_WINDOWS !== '1') throw Error('MANGO_SIGN_WINDOWS must be 0 or 1');
  if (platform !== 'win32') throw Error('Authenticode signing requires Windows');
  const thumbprint = env.MANGO_SIGN_CERT_SHA1 || '';
  if (!/^[A-Fa-f0-9]{40}$/.test(thumbprint)) throw Error('A code-signing certificate thumbprint is required (MANGO_SIGN_CERT_SHA1)');
  const store = env.MANGO_SIGN_STORE || 'CurrentUser';
  if (!['CurrentUser', 'LocalMachine'].includes(store)) throw Error('Invalid Windows certificate store');
  const timestamp = env.MANGO_SIGN_TIMESTAMP_URL || 'http://timestamp.digicert.com';
  if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[a-z0-9._/-]*)?$/i.test(timestamp)) throw Error('Invalid RFC3161 timestamp service URL');
  return { enabled: true, thumbprint: thumbprint.toUpperCase(), store, timestamp };
}

function invoke(mode, target, report, env = process.env) {
  const config = configuration(env);
  if (!config.enabled) throw Error('Signing was not explicitly enabled');
  const args = ['-NoProfile', '-NonInteractive', '-File', path.join(__dirname, 'sign-windows.ps1'), '-Mode', mode];
  if (target) args.push('-Path', path.resolve(target));
  if (report) args.push('-Report', report);
  const result = cp.spawnSync('powershell.exe', args, { stdio: 'inherit', windowsHide: true, env: { ...env, MANGO_SIGN_CERT_SHA1: config.thumbprint, MANGO_SIGN_STORE: config.store, MANGO_SIGN_TIMESTAMP_URL: config.timestamp } });
  if (result.error || result.status !== 0) throw Error('Windows signing/verification failed: ' + (result.error?.message || result.status));
}

function verify(target) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-signatures-'));
  try {
    const report = path.join(temporary, 'report.json');
    invoke('Verify', target, report);
    const evidence = JSON.parse(fs.readFileSync(report, 'utf8').replace(/^\uFEFF/, ''));
    if (evidence.status !== 'verified' || !Array.isArray(evidence.files) || evidence.files.length === 0) throw Error('Missing signature verification evidence');
    return evidence;
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}

module.exports = { configuration, invoke, verify };
if (require.main === module) {
  try {
    if (process.argv[2] !== 'sign-file' || !process.argv[3]) throw Error('Usage: windows-signing.cjs sign-file PATH');
    invoke('Sign', process.argv[3]);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
