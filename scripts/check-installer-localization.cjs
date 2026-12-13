'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');

function parse(file) {
  const bytes = fs.readFileSync(file);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Inno also ships legacy ANSI translations with a declared code page.
    const codepage = /^LanguageCodePage=(\d+)/mi.exec(bytes.toString('latin1'))?.[1];
    const encoding = { 932: 'shift_jis', 1251: 'windows-1251', 1252: 'windows-1252' }[codepage];
    assert(encoding, file + ': unsupported language encoding');
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  }
  const sections = new Map();
  let current;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const section = /^\[([^\]]+)\]\s*$/.exec(line);
    if (section) {
      current = new Map();
      sections.set(section[1], current);
    } else if (current && /^[A-Za-z]\w*=/.test(line)) {
      const separator = line.indexOf('=');
      current.set(line.slice(0, separator), line.slice(separator + 1));
    }
  }
  return sections;
}

const placeholders = value => [...new Set(value.match(/%\d+/g) || [])].sort();

function check(source = path.resolve(__dirname, '../vendor/code-oss'), compiler) {
  compiler ||= path.join(path.dirname(createRequire(path.join(source, 'package.json')).resolve('innosetup/package.json')), 'bin');
  const english = parse(path.join(compiler, 'Default.isl'));
  const customEnglish = parse(path.join(source, 'build/win32/i18n/messages.en.isl'));
  assert(![...customEnglish.get('CustomMessages').keys()].some(key => key.startsWith('CopilotCli')),
    'Mango must not emit unused Copilot installer messages');
  const installer = fs.readFileSync(path.join(source, 'build/win32/code.iss'), 'utf8');
  const languages = installer.match(/^\[Languages\]\r?\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m)?.[1];
  assert(languages, 'Installer languages section is missing');
  let count = 0;
  for (const line of languages.split(/\r?\n/).filter(line => /^Name:/.test(line))) {
    const language = /^Name: "([^"]+)"; MessagesFile: "([^"]+)"/.exec(line);
    assert(language, 'Unsupported installer language declaration: ' + line);
    const merged = new Map();
    for (const item of language[2].split(',')) {
      const file = item.replace(/^compiler:/, compiler + '/').replace('{#RepoDir}', source).replaceAll('\\', '/');
      for (const [section, entries] of parse(file)) {
        if (!merged.has(section)) merged.set(section, new Map());
        for (const [key, value] of entries) merged.get(section).set(key, value);
      }
    }
    // Validate what Inno actually merges, including base-language messages.
    // Newline placement and repeated arguments may differ in a translation.
    for (const section of ['Messages', 'CustomMessages']) {
      const expected = new Map([...(english.get(section) || []), ...(customEnglish.get(section) || [])]);
      const actual = merged.get(section) || new Map();
      for (const [key, value] of expected) {
        if (!actual.has(key) && value === '') continue; // Empty optional compiler messages have no fallback text.
        assert(actual.has(key), language[1] + ': missing [' + section + '] ' + key);
        assert.deepEqual(placeholders(actual.get(key)), placeholders(value), language[1] + ': placeholder mismatch ' + key);
      }
      assert(![...actual.values()].some(value => value.includes('Visual Studio Code')), language[1] + ': stale product name');
    }
    count++;
  }
  assert.equal(count, 13, 'Expected all 13 installer languages');
  console.log(`PASS: ${count} installer languages; ${english.get('Messages').size} base messages per language, active custom keys and placeholders; unused Copilot strings excluded.`);
  return { languages: count, baseMessages: english.get('Messages').size };
}

if (require.main === module) check();
module.exports = { check };
