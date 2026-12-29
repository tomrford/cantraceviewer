import { Worker } from 'node:worker_threads';

import type { ParsingLimits } from '@/core/limits';
import { createRpcClient } from '@/core/rpc-client';

export function createNodeClient(limits?: ParsingLimits) {
	return createRpcClient(({ message, fail }) => {
		const worker = new Worker(new URL('./node-worker.ts', import.meta.url));
		let stopping = false;
		worker.on('message', message);
		worker.on('error', fail);
		worker.on('messageerror', fail);
		worker.on('exit', (code) => {
			if (!stopping) fail(new Error(`Worker exited unexpectedly with code ${code}`));
		});
		return {
			postMessage(request, transfer) {
				worker.postMessage(request, transfer);
			},
			async terminate() {
				stopping = true;
				await worker.terminate();
			}
		};
	}, limits);
}
