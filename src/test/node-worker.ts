import { readFile } from 'node:fs/promises';
import { parentPort } from 'node:worker_threads';

import { createDirectClient, wasmUrl } from '../core/direct.ts';
import type { WorkerRequest, WorkerResponse } from '../core/protocol.ts';
import { startWorkerRuntime, type WorkerRuntimeEndpoint } from '../core/worker-runtime.ts';

const port = parentPort;
if (!port) {
	throw new Error('the cantraceviewer worker entry must run inside a worker thread');
}

const endpoint: WorkerRuntimeEndpoint = {
	postMessage(message: WorkerResponse, transfer = []) {
		port.postMessage(message, transfer as ArrayBuffer[]);
	},
	addEventListener(_type, listener) {
		port.on('message', (data) => listener({ data: data as WorkerRequest }));
	}
};

startWorkerRuntime(endpoint, async (limits) => {
	const bytes = await readFile(wasmUrl);
	return createDirectClient(await WebAssembly.compile(bytes), limits);
});
