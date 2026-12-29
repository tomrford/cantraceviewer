import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { runInNewContext } from 'node:vm';

const dist = resolve(import.meta.dirname, '../dist');
const output = await readdir(dist, { recursive: true });

const origin = 'https://example.org';
const listeners = new Map();
const requests = new Map();
const cache = {
	addAll(entries) {
		for (const request of entries) {
			const url = new URL(request.url);
			assert.equal(url.origin, origin);
			requests.set(url.pathname + url.search, request.integrity);
		}
	}
};
runInNewContext(await readFile(join(dist, 'sw.js'), 'utf8'), {
	self: {
		location: { origin },
		addEventListener: (name, listener) => listeners.set(name, listener)
	},
	caches: { open: async () => cache },
	URL,
	Response,
	Request: class extends Request {
		constructor(path, options) {
			super(new URL(path, origin), options);
		}
	}
});
let install;
listeners.get('install')({
	waitUntil(promise) {
		install = promise;
	}
});
assert(install, 'installation must wait for the precache');
await install;

// The production edge can rewrite HTML. A navigation must use this build's shell.
assert(!requests.has('/'), 'offline install must not depend on the live HTML');
let navigation;
listeners.get('fetch')({
	request: { method: 'GET', mode: 'navigate', url: origin + '/?renderer=canvas' },
	respondWith(response) {
		navigation = response;
	}
});
const shell = await navigation;
assert.match(shell.headers.get('content-type'), /^text\/html/i);
assert.equal(await shell.text(), await readFile(join(dist, 'index.html'), 'utf8'));

const files = ['example.mf4', 'favicon.svg'];
for (const path of output) {
	if (path.startsWith('assets' + sep) && (await stat(join(dist, path))).isFile()) {
		files.push(path.split(sep).join('/'));
	}
}
for (const path of files) {
	const route = '/' + path;
	const bytes = await readFile(join(dist, path));
	assert.equal(
		requests.get(route),
		'sha256-' + createHash('sha256').update(bytes).digest('base64'),
		route
	);
}
assert.equal(requests.size, files.length);
