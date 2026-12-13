'use strict';
// Callback/sync entry points used by pinned build tools. Matching and traversal
// are implemented exclusively by the maintained glob engine, never glob 5-8.
const engine = require('glob-engine');
function glob(pattern, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  options = { windowsPathsNoEscape: process.platform === 'win32', ...(options || {}) };
  if (options.sync) {
    if (callback) throw new TypeError('A synchronous glob cannot use a callback');
    return engine.globSync(pattern, options);
  }
  const result = engine.glob(pattern, options);
  if (!callback) return result;
  result.then(files => callback(null, files), error => callback(error));
}
Object.assign(glob, engine, { glob, sync: (pattern, options) => engine.globSync(pattern, { windowsPathsNoEscape: process.platform === 'win32', ...options }) });
glob[require('node:util').promisify.custom] = (pattern, options) => glob(pattern, options);
module.exports = glob;
