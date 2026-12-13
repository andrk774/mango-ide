'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { once } = require('node:events');
const root = path.resolve(__dirname, '..');
const upstream = path.join(root, 'vendor/code-oss');
const requireUpstream = createRequire(path.join(upstream, 'package.json'));
const requireBuild = createRequire(path.join(upstream, 'build/package.json'));
const requireCopilot = createRequire(path.join(upstream, 'extensions/copilot/package.json'));
const requireAuth = createRequire(path.join(upstream, 'extensions/microsoft-authentication/package.json'));
const checks = [];

async function collect(...streams) {
  const output = [];
  await pipeline(...streams, async source => { for await (const file of source) output.push(file); });
  return output;
}

async function main() {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'mango-migrations-'));
  try {
    const { gulp, sourcemaps, srcOptionalDirectory } = await import(pathToFileURL(path.join(upstream, 'build/lib/gulp/facade.ts')).href);
    const input = path.join(temporary, 'input'), output = path.join(temporary, 'output');
    await fs.mkdir(input);
    const binary = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 256));
    await fs.writeFile(path.join(input, 'native.bin'), binary);
    await fs.writeFile(path.join(input, 'note.txt'), 'Mango Манго\n');
    await fs.writeFile(path.join(input, 'excluded.txt'), 'excluded');
    const globRoot = input.replaceAll('\\', '/');
    await collect(gulp.src([globRoot + '/*.{bin,txt}', '!' + globRoot + '/excluded.txt'], { base: input }), gulp.dest(output));
    assert.deepEqual({ files: (await fs.readdir(output)).sort(), binary: await fs.readFile(path.join(output, 'native.bin')), text: await fs.readFile(path.join(output, 'note.txt'), 'utf8') }, { files: ['native.bin', 'note.txt'], binary, text: 'Mango Манго\n' });
    checks.push('Gulp 5 facade: binary/text round trip and glob exclusions');
    assert.deepEqual(await collect(srcOptionalDirectory(path.join(temporary, 'missing-policies'))), []);
    const optionalAssets = await collect(srcOptionalDirectory(input));
    assert.deepEqual(optionalAssets.find(file => file.basename === 'native.bin').contents, binary);
    assert.throws(() => srcOptionalDirectory(path.join(input, 'native.bin')), /Expected optional asset directory/);
    await fs.writeFile(path.join(input, '.metadata'), 'fixture');
    const optionalWithBase = await collect(srcOptionalDirectory(input, { base: temporary, dot: true }));
    assert.equal(optionalWithBase.find(file => file.basename === '.metadata').relative.replaceAll('\\', '/'), 'input/.metadata');
    checks.push('Optional generated assets: absent/present directory, invalid file path, hidden files and preserved base');

    const g = requireUpstream('gulp'), order = [];
    await new Promise((resolve, reject) => g.series(done => { order.push(1); done(); }, done => { order.push(2); done(); })(error => error ? reject(error) : resolve()));
    assert.deepEqual(order, [1, 2]);
    let changed, timer;
    const change = new Promise((resolve, reject) => { changed = resolve; timer = setTimeout(() => reject(Error('Gulp watcher timeout')), 15000); });
    // Polling avoids relying on platform-specific kernel event coalescing in CI.
    const watcher = g.watch(globRoot + '/*.txt', { ignoreInitial: true, usePolling: true, interval: 50, delay: 20 }, done => { changed(); done(); });
    try { await once(watcher, 'ready'); await fs.writeFile(path.join(input, 'note.txt'), 'changed'); await change; }
    finally { clearTimeout(timer); await watcher.close(); }
    checks.push('Gulp 5 task sequencing and file watcher');

    const Vinyl = requireBuild('vinyl'), { SourceMapConsumer } = requireBuild('source-map');
    for (const [name, content, mode] of [['style.css', '.mango {\n  color: green;\n}\n', 'legacy'], ['identity.css', '.mango { color: blue; }\n', 'identity'], ['module.js', 'const mango = 1;\n', 'identity']]) {
      const file = new Vinyl({ cwd: input, base: input, path: path.join(input, name), contents: Buffer.from(content) });
      const streams = [Readable.from([file]), sourcemaps.init(mode === 'legacy' ? { identityMap: true } : {})];
      if (mode === 'identity') streams.push(sourcemaps.identityMap());
      streams.push(sourcemaps.write('.', { includeContent: true }));
      const files = await collect(...streams), map = JSON.parse(files.find(item => item.basename === name + '.map').contents.toString());
      const consumer = new SourceMapConsumer(map);
      try {
        // The legacy identity-map option preserves the css parser's one-based column.
        assert.equal(consumer.originalPositionFor({ line: 1, column: mode === 'legacy' ? 1 : 0 }).line, 1, name);
        assert.equal(map.sourcesContent[0], content);
        assert.equal(files.some(item => item.basename === name), true);
      } finally { consumer.destroy?.(); }
    }
    checks.push('CSS parser replacement/PostCSS 8: legacy CSS and CSS/JS identity sourcemaps');

    const tarFile = path.join(temporary, 'files.tgz');
    requireUpstream('tar').createSync({ file: tarFile, cwd: input, gzip: true }, ['native.bin', 'note.txt']);
    const { untar } = await import(pathToFileURL(path.join(upstream, 'build/lib/util.ts')).href);
    const unpacked = await collect(Readable.from([new Vinyl({ path: tarFile, contents: await fs.readFile(tarFile) })]), untar());
    assert.deepEqual(unpacked.map(file => ({ name: file.relative, contents: file.contents })), [{ name: 'native.bin', contents: binary }, { name: 'note.txt', contents: Buffer.from('changed') }]);
    checks.push('tar 8 synchronous create and upstream Vinyl untar round trip');

    const { z } = requireCopilot('zod');
    assert.equal(requireCopilot('zod/package.json').version, '4.6.6');
    const schema = z.object({ title: z.string(), count: z.number(), extra: z.string().optional() });
    assert.deepEqual(schema.parse({ title: 'Mango', count: 2 }), { title: 'Mango', count: 2 });
    assert.equal(schema.safeParse({ title: 'Mango', count: 'two' }).success, false);
    const openai = requireCopilot('openai/helpers/zod'), anthropic = requireCopilot('@anthropic-ai/sdk/helpers/zod');
    const outputSchema = z.object({ title: z.string(), count: z.number() });
    assert.equal(openai.zodResponseFormat(outputSchema, 'mango').json_schema.schema.properties.title.type, 'string');
    assert.equal(anthropic.zodOutputFormat(outputSchema).schema.properties.count.type, 'number');
    checks.push('Zod 4 parsing and OpenAI/Anthropic structured-output schemas, offline');

    const { McpServer } = requireCopilot('@modelcontextprotocol/sdk/server/mcp.js');
    const { Client } = requireCopilot('@modelcontextprotocol/sdk/client');
    const { InMemoryTransport } = requireCopilot('@modelcontextprotocol/sdk/inMemory.js');
    const server = new McpServer({ name: 'mango-migration', version: '1' });
    const client = new Client({ name: 'mango-migration-test', version: '1' });
    server.registerTool('describe', { inputSchema: { title: z.string() } }, async ({ title }) => ({ content: [{ type: 'text', text: title }] }));
    const [left, right] = InMemoryTransport.createLinkedPair();
    try {
      await Promise.all([server.connect(left), client.connect(right)]);
      assert.equal((await client.listTools()).tools[0].inputSchema.properties.title.type, 'string');
      assert.deepEqual((await client.callTool({ name: 'describe', arguments: { title: 'Mango' } })).content, [{ type: 'text', text: 'Mango' }]);
    } finally { await Promise.allSettled([client.close(), server.close()]); }
    checks.push('MCP tool registration, JSON schema and invocation with Zod 4, in memory');

    for (const folder of ['', 'remote']) {
      const req = createRequire(path.join(upstream, folder, 'package.json'));
      const { SandboxRuntimeConfigSchema } = await import(pathToFileURL(req.resolve('@vscode/sandbox-runtime')).href);
      const config = { network: { allowedDomains: ['example.test'], deniedDomains: [] }, filesystem: { denyRead: [], allowWrite: [temporary], denyWrite: [] } };
      assert.deepEqual(SandboxRuntimeConfigSchema.parse(config), config);
      assert.equal(SandboxRuntimeConfigSchema.safeParse({ ...config, network: { allowedDomains: 'example.test', deniedDomains: [] } }).success, false);
    }
    checks.push('Root and remote sandbox configuration schemas with Zod 4, no process execution');

    for (const req of [requireAuth, requireBuild]) {
      const { PublicClientApplication } = req('@azure/msal-node');
      const app = new PublicClientApplication({ auth: { clientId: '00000000-0000-4000-8000-000000000001' } });
      const cache = app.getTokenCache(), serialized = cache.serialize();
      cache.deserialize(serialized);
      assert.deepEqual(await cache.getAllAccounts(), []);
    }
    checks.push('MSAL 7 empty token-cache round trip in extension and build roots, offline');

    const esbuild = requireBuild('esbuild');
    const flowsFile = path.join(temporary, 'flows.cjs');
    await esbuild.build({ entryPoints: [path.join(upstream, 'extensions/microsoft-authentication/src/node/flows.ts')], outfile: flowsFile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent', plugins: [{ name: 'offline-vscode-contract', setup(build) {
      build.onResolve({ filter: /^vscode$/ }, () => ({ path: 'vscode', namespace: 'test' }));
      build.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'exports.env={openExternal:async()=>true};exports.Uri={parse:value=>({toString:()=>value})};', loader: 'js' }));
    } }] });
    const { allFlows, getMsalFlows, ExtensionHost } = require(flowsFile);
    assert.deepEqual(allFlows.map(flow => flow.label), ['default', 'device code']);
    assert.deepEqual(getMsalFlows({ extensionHost: ExtensionHost.Remote, supportedClient: true, isBrokerSupported: false, isPortableMode: false }).map(flow => flow.label), ['device code']);
    const requests = [];
    const cachedPca = { isBrokerAvailable: false, acquireTokenInteractive: async request => { requests.push(request); return { account: {} }; }, acquireTokenByDeviceCode: async request => { requests.push(request); return { account: {} }; } };
    for (const flow of allFlows) await flow.trigger({ cachedPca, authority: 'https://login.microsoftonline.com/common', scopes: ['scope'], claims: '{}', resource: 'https://example.test/resource', logger: { info() {} } });
    assert.deepEqual(requests.map(request => ({ resource: request.resource, claims: request.claims, scopes: request.scopes, legacy: 'loopbackClient' in request || 'responseMode' in request })), Array(2).fill({ resource: 'https://example.test/resource', claims: '{}', scopes: ['scope'], legacy: false }));
    checks.push('MSAL flow selection and resource/claims forwarding with offline service doubles');

    const { ZipFile } = requireUpstream('yazl'), zip = new ZipFile();
    zip.addBuffer(Buffer.from('header\n'), 'include/mango.h'); zip.addBuffer(binary, 'libc++.a');
    const archive = path.join(temporary, 'sdk.zip');
    const written = pipeline(zip.outputStream, require('node:fs').createWriteStream(archive)); zip.end(); await written;
    const extraction = path.join(temporary, 'sdk');
    await (await requireBuild('unzipper').Open.file(archive)).extract({ path: extraction });
    assert.deepEqual({ header: await fs.readFile(path.join(extraction, 'include/mango.h'), 'utf8'), library: await fs.readFile(path.join(extraction, 'libc++.a')) }, { header: 'header\n', library: binary });
    checks.push('Replacement ZIP reader: nested headers and binary library round trip');

    const report = { checkedAt: new Date().toISOString(), node: process.version, platform: process.platform, status: 'PASS', checks, patches: require('./build-patches.cjs').patchManifest(), scope: 'Ordinary API contracts only; no real Microsoft login, broker session, AI request or production installation.' };
    await fs.mkdir(path.join(root, 'evidence'), { recursive: true });
    await fs.writeFile(path.join(root, 'evidence/upstream-migrations.json'), JSON.stringify(report, null, 2) + '\n');
    console.log('PASS: ' + checks.length + ' upstream migration compatibility checks.');
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
main().catch(error => { console.error('Completed checks:', checks); console.error(error); process.exitCode = 1; });
