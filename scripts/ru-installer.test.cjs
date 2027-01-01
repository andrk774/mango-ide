'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const patch = require('../patches/code-oss-mango-build.json');
const { before, after } = patch.files.find(f => f.path === 'build/win32/code.iss').replacements[0];

function section(text, name) {
  return text.split('[' + name + ']')[1].split(/^\[/m)[0];
}

test('Inno patch matches the exact pinned Code-OSS input and is idempotent', () => {
  assert.equal(createHash('sha256').update(before).digest('hex'),
    '5d214a8f02de28af97814c76be5218cdb4235dbbab6c86b0906e2f742e1b5a14');
  assert.equal(before.replace(before, after), after);
  assert.equal(after.replace(before, after), after);
});

test('Russian is the fresh setup default, with existing language support and /LANG intact', () => {
  // Inno Setup 6.4.1 uses the first [Languages] entry when OS detection is disabled.
  const setup = section(after, 'Setup');
  assert.deepEqual(setup.match(/^LanguageDetectionMethod=.*$/gmi), ['LanguageDetectionMethod=none']);
  assert.deepEqual(setup.match(/^ShowLanguageDialog=.*$/gmi), ['ShowLanguageDialog=no']);
  assert.doesNotMatch(setup, /^UsePreviousLanguage=no$/mi);
  const declarations = text => section(text, 'Languages').split(/\r?\n/).filter(l => l.startsWith('Name:'));
  const languages = declarations(after);
  assert.match(languages[0], /^Name: "russian"; MessagesFile: .*Russian\.isl,.*messages\.ru\.isl"/);
  assert.equal(languages.length, 13);
  assert.deepEqual(languages.sort(), declarations(before).sort());
});
