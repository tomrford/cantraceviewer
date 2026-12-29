// The production build prepends the manifest after prerendering the app.
const { version, shell, integrity } = self.precache;
const prefix = 'cantraceviewer:precache:';
const cacheName = prefix + version;

self.addEventListener('install', (event) => {
	// A missing or mismatched asset must reject the whole install.
	const requests = Object.entries(integrity).map(
		([path, hash]) =>
			new Request(path, {
				integrity: hash,
				cache: path.startsWith('/assets/') ? 'force-cache' : 'no-cache'
			})
	);
	event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(requests)));
});

// Keep the previous build and its lazy chunks until its last tab closes.
self.addEventListener('activate', (event) => {
	event.waitUntil(activate());
});

async function activate() {
	for (const key of await caches.keys()) {
		if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
	}
	// Cover lazy requests from the first visit without reloading an open trace.
	await self.clients.claim();
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;

	// Navigation options such as ?renderer=canvas use the same app shell.
	if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
		event.respondWith(
			new Response(shell, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
		);
		return;
	}
	const path = url.pathname + url.search;
	if (!Object.hasOwn(integrity, path)) return;
	event.respondWith(serve(path, request));
});

async function serve(path, request) {
	const cached = await caches.match(path, { cacheName }).catch(() => undefined);
	return cached ?? fetch(request);
}
