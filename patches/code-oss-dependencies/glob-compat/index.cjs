/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';
// Callback/sync entry points used by pinned build tools. Matching and traversal
// are implemented exclusively by the maintained glob engine, never glob 5-8.
const engine = require('glob-engine');
const fs = require('node:fs'), path = require('node:path');
function filesOnly(matches, options) {
  if (!options.nodir) return matches;
  // Legacy nodir excludes directory symlinks too; glob 14 reports those links.
  return matches.filter(file => {
    try { return !fs.statSync(path.resolve(options.cwd || '.', file)).isDirectory(); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false; throw error; }
  });
}
function sync(pattern, options = {}) {
  return filesOnly(engine.globSync(pattern, { windowsPathsNoEscape: process.platform === 'win32', ...options }), options);
}
function glob(pattern, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  options = { windowsPathsNoEscape: process.platform === 'win32', ...(options || {}) };
  if (options.sync) {
    if (callback) throw new TypeError('A synchronous glob cannot use a callback');
    return sync(pattern, options);
  }
  const result = engine.glob(pattern, options).then(files => filesOnly(files, options));
  if (!callback) return result;
  result.then(files => callback(null, files), error => callback(error));
}
Object.assign(glob, engine, { glob, sync });
glob[require('node:util').promisify.custom] = (pattern, options) => glob(pattern, options);
module.exports = glob;
