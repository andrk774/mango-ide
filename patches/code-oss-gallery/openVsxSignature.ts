// Signed Open VSX packages. Trust only the registry pinned in the product build.
// Key source: https://open-vsx.org/api/-/public-key/14ccb407-4e79-41ed-be5a-6d608325c45a
// Review the registry's new key before shipping a key rotation.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { fromBuffer } from 'yauzl';

const publicKey = 'MCowBQYDK2VwAyEAje+vAaSS1zHV5WHCJSa5UXvxRo6+yerEU3IEmtuEuF4=';
const MiB = 1024 * 1024;

type FileInfo = { size?: number; digests?: { sha256?: string } };
type Visitor = (name: string, digest: string, size: number, data: Buffer) => void;

async function boundedFile(path: string, limit: number): Promise<Buffer> {
	const info = await stat(path);
	if (!info.isFile() || info.size > limit) { throw new Error('Invalid package size'); }
	const contents = await readFile(path);
	if (contents.length !== info.size) { throw new Error('File changed during verification'); }
	return contents;
}

// Read one member at a time. Retain only the signature, manifest and package metadata.
function scan(input: Buffer, signature: boolean, visit: Visitor): Promise<void> {
	return new Promise((resolve, reject) => {
		fromBuffer(input, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (err, zip) => {
			if (err || !zip) { reject(err); return; }
			const names = new Set<string>();
			const limit = signature ? 32 * MiB : 4096 * MiB;
			let expanded = 0;
			let done = false;
			const fail = (error: unknown) => {
				if (done) { return; }
				done = true;
				zip.close();
				reject(error);
			};
			zip.on('error', fail);
			zip.on('end', () => { if (!done) { done = true; zip.close(); resolve(); } });
			zip.on('entry', entry => {
				const name = entry.fileName;
				if (names.has(name) || names.size >= 80000 || entry.uncompressedSize > limit - expanded) {
					fail(new Error('Invalid archive entry')); return;
				}
				names.add(name);
				if (signature && !['.signature.sig', '.signature.manifest', '.signature.p7s'].includes(name)) {
					fail(new Error('Unexpected signature member')); return;
				}
				if (name.endsWith('/')) {
					if (entry.uncompressedSize !== 0) { fail(new Error('Nonempty directory')); return; }
					zip.readEntry(); return;
				}
				const retain = signature || name === 'extension/package.json';
				if (retain && !signature && entry.uncompressedSize > 4 * MiB) { fail(new Error('Invalid metadata size')); return; }
				zip.openReadStream(entry, (error, stream) => {
					if (error || !stream) { fail(error); return; }
					const hash = createHash('sha256');
					const chunks: Buffer[] = [];
					let bytes = 0;
					stream.on('error', fail);
					stream.on('data', (chunk: Buffer) => {
						if (done) { return; }
						bytes += chunk.length;
						expanded += chunk.length;
						if (bytes > entry.uncompressedSize || expanded > limit) { fail(new Error('Invalid expansion')); return; }
						hash.update(chunk);
						if (retain) { chunks.push(chunk); }
					});
					stream.on('end', () => {
						if (done) { return; }
						try {
							if (bytes !== entry.uncompressedSize) { throw new Error('Short entry'); }
							visit(name, hash.digest('base64'), bytes, Buffer.concat(chunks));
							zip.readEntry();
						} catch (e) { fail(e); }
					});
				});
			});
			zip.readEntry();
		});
	});
}

function matches(info: FileInfo | undefined, size: number, digest: string): boolean {
	return info?.digests?.sha256 === digest && (info.size === undefined || info.size === size);
}

export async function verifyOpenVsx(id: string, version: string, path: string, signaturePath: string): Promise<boolean> {
	try {
		const parts = new Map<string, Buffer>();
		await scan(await boundedFile(signaturePath, 32 * MiB), true, (name, _, _size, bytes) => parts.set(name, bytes));
		const sig = parts.get('.signature.sig');
		const manifest = parts.get('.signature.manifest');
		if (sig?.length !== 64 || !manifest || parts.get('.signature.p7s')?.length) { return false; }
		const pkg = await boundedFile(path, 768 * MiB);
		const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
		if (!verify(null, pkg, key, sig)) { return false; }
		const meta: { package: FileInfo; entries: Record<string, FileInfo> } = JSON.parse(manifest.toString('utf8'));
		if (!matches(meta.package, pkg.length, createHash('sha256').update(pkg).digest('base64'))) { return false; }
		const remaining = new Set(Object.keys(meta.entries));
		let identified = false;
		await scan(pkg, false, (name, digest, size, data) => {
			const index = Buffer.from(name, 'utf8').toString('base64');
			if (!remaining.delete(index) || !matches(meta.entries[index], size, digest)) { throw new Error('Invalid member digest'); }
			if (name === 'extension/package.json') {
				const metadata = JSON.parse(data.toString('utf8').replace(/^\uFEFF/, ''));
				identified = typeof metadata.publisher === 'string' && typeof metadata.name === 'string'
					&& (metadata.publisher + '.' + metadata.name).toLowerCase() === id.toLowerCase() && metadata.version === version;
			}
		});
		return identified && remaining.size === 0;
	} catch {
		return false;
	}
}
