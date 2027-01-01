'use strict';

// Emit a data-only system extension into the native build before packaging.
// No user state or extension marketplace is required on first launch.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {readRuData} = require('./ru-data.cjs');
const {version} = require('../upstream.lock.json');

function installRussianPack(appRoot) {
  const {core, extensions, license} = readRuData();
  const target = path.join(appRoot, 'extensions', 'mango-ru');
  const metadata = JSON.parse(fs.readFileSync(path.join(appRoot, 'out', 'nls.keys.json'), 'utf8'));
  let matched = 0, total = 0;
  for (const [module, keys] of metadata) {
    for (const key of keys) {
      total++;
      if (typeof core[module]?.[key] === 'string' && core[module][key]) matched++;
    }
  }
  if (!total || matched / total < 0.85) throw Error('Incompatible Russian catalog: '+matched+'/'+total);
  fs.mkdirSync(target);
  fs.mkdirSync(path.join(target, 'translations'));
  const translations = [];
  const digest = createHash('sha256');
  function emit(id, contents) {
    if (!/^[\w-]+(?:\.[\w-]+)*$/.test(id)) throw Error('Invalid translation identifier');
    const file = 'translations/' + id + '.i18n.json';
    const data = JSON.stringify(contents);
    fs.writeFileSync(path.join(target, file), data);
    translations.push({id, path: './' + file});
    digest.update(data);
  }
  emit('vscode', {contents: core});
  for (const [id, data] of Object.entries(extensions)) emit(id, data);
  const manifest = {
    name: 'mango-ru', publisher: 'mango', version,
    displayName: 'Русский язык для Mango IDE',
    description: 'Встроенные переводы редактора и расширений из пакета MS-CEINTL.',
    license: 'MIT', engines: {vscode: '^'+version}, categories: ['Language Packs'],
    mangoCatalogHash: digest.digest('hex'),
    contributes: {localizations: [{
      languageId: 'ru', languageName: 'Russian', localizedLanguageName: 'Русский', translations
    }]}
  };
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(manifest, null, 2)+'\n');
  fs.writeFileSync(path.join(target, 'LICENSE.md'), license);
  console.log('Russian catalog: '+matched+'/'+total+' application messages, '+(translations.length-1)+' extension catalogs.');
  return {matched, total, target};
}
module.exports = {installRussianPack};
