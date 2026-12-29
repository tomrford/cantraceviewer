import { readFileSync } from 'node:fs';

import { createDirectClient, wasmUrl } from 'cantraceviewer/direct';

import { initSync } from '../../packages/core/dist/wasm-bindgen/cantraceviewer.js';
import { measure } from './measure.mjs';

const client = createDirectClient(await WebAssembly.compile(readFileSync(wasmUrl)));
try {
	const row = await measure(client, readFileSync(0), JSON.parse(process.argv[2]), false);
	row.wasmLinearHighWaterPages = initSync().memory.buffer.byteLength / 65536;
	console.log(JSON.stringify(row));
} finally {
	client.close();
}
