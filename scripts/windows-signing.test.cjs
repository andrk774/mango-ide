'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { configuration } = require('./windows-signing.cjs');
test('unsigned candidates need no identity and cannot be mistaken for signed builds', () => {
  assert.deepEqual(configuration({}, 'win32'), { enabled: false });
  assert.throws(() => configuration({ MANGO_SIGN_WINDOWS: 'true' }, 'win32'), /0 or 1/);
});
test('requesting signing without a Windows signing identity fails closed', () => {
  assert.throws(() => configuration({ MANGO_SIGN_WINDOWS: '1' }, 'win32'), /thumbprint/);
  assert.throws(() => configuration({ MANGO_SIGN_WINDOWS: '1' }, 'linux'), /Windows/);
});
test('signing configuration accepts a certificate reference and rejects malformed input', () => {
  const env = { MANGO_SIGN_WINDOWS: '1', MANGO_SIGN_CERT_SHA1: 'a'.repeat(40) };
  assert.equal(configuration(env, 'win32').thumbprint, 'A'.repeat(40));
  for (const override of [{ MANGO_SIGN_STORE: 'Other' }, { MANGO_SIGN_TIMESTAMP_URL: 'https://example.test/;command' }, { MANGO_SIGN_CERT_SHA1: 'a'.repeat(40) + ' ' }]) assert.throws(() => configuration({ ...env, ...override }, 'win32'));
});
