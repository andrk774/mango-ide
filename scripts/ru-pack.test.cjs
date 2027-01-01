'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const test = require('node:test');
const {installRussianPack} = require('./build-ru-pack.cjs');

function fixture(t, id, keys) {
  const root = fs.mkdtempSync(join(tmpdir(), 'mango-ru-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.mkdirSync(join(root, 'extensions'));
  fs.mkdirSync(join(root, 'out'));
  fs.writeFileSync(join(root, 'out', 'nls.keys.json'), JSON.stringify([[id, keys]]));
  return root;
}
test('bundled catalog installs offline for the pinned editor and includes extension translations', t => {
  const id = 'vs/workbench/contrib/localization/common/localizationsActions';
  const root = fixture(t, id, ['configureLocale', 'chooseLocale']);
  const {matched, total, target} = installRussianPack(root);
  assert.equal(matched, 2);
  assert.equal(total, 2);
  const read = file => JSON.parse(fs.readFileSync(join(target,file), 'utf8'));
  const manifest = read('package.json');
  assert.equal(manifest.version, require('../upstream.lock.json').version);
  assert.equal(manifest.main, undefined);
  assert.match(manifest.mangoCatalogHash, /^[0-9a-f]{64}$/);
  assert.ok(fs.statSync(join(target,'LICENSE.md')).size > 0);
  const [lang] = manifest.contributes.localizations;
  assert.equal(lang.languageId, 'ru');
  const data = Object.fromEntries(lang.translations.map(item => [item.id,read(item.path)]));
  assert.equal(data.vscode.contents[id].chooseLocale, 'Выберите язык интерфейса');
  assert.equal(Object.keys(data).length, 95);
  assert.ok(data['vscode.git'].contents);
});
test('mismatched catalog fails before writing a partial package', t => {
  const root = fixture(t, 'unrelated', ['key']);
  assert.throws(() => installRussianPack(root), /Incompatible Russian catalog/);
  assert.deepEqual(fs.readdirSync(join(root,'extensions')), []);
});
