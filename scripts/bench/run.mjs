import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { arch, cpus, platform, release } from 'node:os';

import { chromium } from 'playwright-core';

import { cases } from './cases.mjs';

const trials = Number(process.env.TRIALS ?? 3);
if (!Number.isSafeInteger(trials) || trials < 1)
	throw new Error('TRIALS must be a positive integer');
const modes = ['node-direct', 'chromium-direct', 'chromium-worker'];
const sha256 = (bytes) => hash('sha256', bytes);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const core = 'src/core/';

// Serve only parser modules, the shared measurement code and one in-memory trace.
const files = new Map([
	['/', '<!doctype html><title>Core benchmark</title>'],
	['/measure.mjs', readFileSync('scripts/bench/measure.mjs')]
]);
for (const file of globSync(['*.ts', 'wasm-bindgen/*.{js,wasm}'], {
	cwd: core,
	exclude: ['*.test.ts']
})) {
	const bytes = readFileSync(core + file);
	files.set(
		'/' + file.replaceAll('\\', '/'),
		file.endsWith('.ts') ? stripTypeScriptTypes(bytes.toString()) : bytes
	);
}
const server = createServer(({ url }, res) => {
	if (!files.has(url)) return res.writeHead(404).end();
	const type =
		url === '/'
			? 'text/html'
			: url === '/trace'
				? 'application/octet-stream'
				: url.endsWith('.wasm')
					? 'application/wasm'
					: 'text/javascript';
	res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(files.get(url));
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const report = {
		schema: 2,
		trials,
		commit: git('rev-parse', 'HEAD'),
		dirty: Boolean(git('status', '--porcelain')),
		wasmSha256: sha256(files.get('/wasm-bindgen/cantraceviewer_bg.wasm')),
		benchmarkSha256: sha256(
			Buffer.concat(
				globSync('scripts/bench/*.mjs')
					.sort()
					.map((file) => readFileSync(file))
			)
		),
		node: process.version,
		v8: process.versions.v8,
		chromium: browser.version(),
		host: [platform(), release(), arch(), cpus()[0].model],
		cases: []
	};
	for (const { input, ...spec } of cases()) {
		console.error(spec.name);
		files.set('/trace', input);
		const runs = [];
		for (let trial = 1; trial <= trials; trial++) {
			for (const mode of modes) {
				const result =
					mode === 'node-direct'
						? nodeRun(spec, input)
						: await browserRun(spec, mode === 'chromium-worker');
				runs.push({ mode, trial, ...result });
			}
			modes.push(modes.shift());
		}
		const { dbc, ...workload } = spec;
		report.cases.push({
			...workload,
			traceBytes: input.length,
			traceSha256: sha256(input),
			dbcBytes: Buffer.byteLength(dbc ?? ''),
			dbcSha256: dbc && sha256(dbc),
			runs
		});
	}
	console.log(JSON.stringify(report, null, 2));
} finally {
	server.close();
	await browser.close();
}

function nodeRun(spec, input) {
	const args = ['scripts/bench/node.mjs', JSON.stringify(spec)];
	return JSON.parse(execFileSync(process.execPath, args, { input }));
}

async function browserRun(spec, worker) {
	const page = await browser.newPage();
	try {
		const origin = 'http://127.0.0.1:' + server.address().port;
		await page.goto(origin);
		const client = await page.evaluateHandle(async (worker) => {
			if (worker) return (await import('/client.ts')).createCanTraceClient();
			const { createDirectClient, wasmUrl } = await import('/direct.ts');
			const wasm = await (await fetch(wasmUrl)).arrayBuffer();
			return createDirectClient(await WebAssembly.compile(wasm));
		}, worker);
		const row = await client.evaluate(
			async (client, { spec, worker }) => {
				const { measure } = await import('/measure.mjs');
				const input = await (await fetch('/trace')).arrayBuffer();
				return measure(client, new Uint8Array(input), spec, worker);
			},
			{ spec, worker }
		);
		const realm = worker ? page.workers()[0] : page;
		if (worker && realm?.url() !== origin + '/worker.ts') throw new Error('missing parser Worker');
		row.wasmLinearHighWaterPages = await realm.evaluate(async () => {
			const { initSync } = await import('/wasm-bindgen/cantraceviewer.js');
			return initSync().memory.buffer.byteLength / 65536;
		});
		await client.evaluate((client) => client.close());
		return row;
	} finally {
		await page.close();
	}
}
