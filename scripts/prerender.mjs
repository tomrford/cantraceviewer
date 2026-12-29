// Renders the app shell into dist/index.html after `vite build` so the first paint and crawlers
// get real markup; src/main.tsx hydrates it. Loads the server entry through Vite in memory, so no
// SSR bundle is written next to the static output.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createServer } from 'vite';

process.env.NODE_ENV ??= 'production';

const placeholder = '<!--app-html-->';
const dist = new URL('../dist/', import.meta.url);
const file = new URL('index.html', dist);
const html = await readFile(file, 'utf8');
if (!html.includes(placeholder)) throw new Error(`dist/index.html lacks ${placeholder}`);

const vite = await createServer({
	appType: 'custom',
	logLevel: 'error',
	mode: 'production',
	server: { middlewareMode: true, hmr: false, watch: null }
});
try {
	const { render } = await vite.ssrLoadModule('/src/server.tsx');
	await writeFile(
		file,
		html.replace(placeholder, () => render())
	);
} finally {
	await vite.close();
}

// Include lazy chunks, the parser Worker and WASM even when the first visit never uses them.
const worker = await readFile(new URL('service-worker.js', import.meta.url), 'utf8');
const files = ['example.mf4', 'favicon.svg'];
const assets = await readdir(new URL('assets/', dist), { recursive: true, withFileTypes: true });
for (const asset of assets) {
	if (!asset.isFile()) continue;
	const path = relative(fileURLToPath(dist), join(asset.parentPath, asset.name));
	files.push(path.split(sep).join('/'));
}

const integrity = {};
for (const path of files.sort()) {
	const bytes = await readFile(new URL(path, dist));
	integrity['/' + path] = 'sha256-' + createHash('sha256').update(bytes).digest('base64');
}
// Cloudflare can inject per-request markup into HTML. Ship the exact shell with its worker.
const manifest = { shell: await readFile(file, 'utf8'), integrity };
const version = createHash('sha256').update(worker).update(JSON.stringify(manifest)).digest('hex');
await writeFile(
	new URL('sw.js', dist),
	`self.precache = ${JSON.stringify({ version, ...manifest })};\n${worker}`
);
