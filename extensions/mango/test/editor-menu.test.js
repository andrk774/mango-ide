'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {contributes} = require('../package.json');

test('editor menu keeps both trusted assistant actions and the developer submenu', () => {
  const items = contributes.menus['editor/context'];
  const actions = [
    ['command', 'mango.artex', 'resourceScheme == file'],
    ['command', 'mango.screen', 'editorTextFocus'],
    ['submenu', 'mango.developerMenu', 'resourceScheme == file'],
  ];
  for (const [key, id, context] of actions) {
    const entries = items.filter(item => item[key] === id);
    assert.equal(entries.length, 1, id);
    assert.deepEqual(entries[0].when.split(' && ').sort(), [context, 'isWorkspaceTrusted'].sort());
    if (key === 'command') {
      assert.ok(contributes.commands.some(item => item.command === id), id);
    } else {
      assert.ok(contributes.menus[id].length);
    }
  }
});
