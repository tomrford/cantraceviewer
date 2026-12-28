import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import {
	type ClientWorker,
	type ClientWorkerEvent,
	createCanTraceClientForWorker
} from './client.ts';
import { createDirectClient, type DirectClient, wasmUrl } from './direct.ts';
import { DEFAULT_PARSING_LIMITS, type ParsingLimits } from './limits.ts';
import type { WorkerRequest } from './protocol.ts';
import { startWorkerRuntime, type WorkerRuntimeEndpoint } from './worker-runtime.ts';

const wasm = readFileSync(wasmUrl);
const asc = () =>
	new TextEncoder().encode('base hex timestamps absolute\n0.000 1 100 Rx d 1 00\n').buffer;
type Harness = {
	worker: ClientWorker;
	requests: WorkerRequest[];
	emit(type: 'error' | 'messageerror', event?: ClientWorkerEvent): void;
	terminated(): number;
	breakNextOkResponse(): void;
};

function createHarness(loadClient: (limits: ParsingLimits) => Promise<DirectClient>): Harness {
	const clientListeners = new Map<string, ((event: ClientWorkerEvent) => void)[]>();
	const runtimeListeners: ((event: { data: WorkerRequest }) => void)[] = [];
	const requests: WorkerRequest[] = [];
	let terminateCount = 0;
	let breakOkResponses = 0;

	const endpoint: WorkerRuntimeEndpoint = {
		postMessage(message, transfer = []) {
			if (breakOkResponses > 0 && message.type === 'ok') {
				breakOkResponses -= 1;
				throw new Error('could not clone response');
			}
			const data = structuredClone(message, { transfer });
			queueMicrotask(() => {
				if (terminateCount > 0) return;
				for (const listener of clientListeners.get('message') ?? []) listener({ data });
			});
		},
		addEventListener(_type, listener) {
			runtimeListeners.push(listener);
		}
	};

	const worker: ClientWorker = {
		postMessage(message, transfer) {
			const data = structuredClone(message, { transfer });
			if (data.method !== 'init') requests.push(data);
			queueMicrotask(() => {
				for (const listener of runtimeListeners) listener({ data });
			});
		},
		addEventListener(type, listener) {
			const list = clientListeners.get(type) ?? [];
			list.push(listener);
			clientListeners.set(type, list);
		},
		terminate() {
			terminateCount += 1;
		}
	};

	startWorkerRuntime(endpoint, loadClient);
	return {
		worker,
		requests,
		emit(type, event = {}) {
			for (const listener of clientListeners.get(type) ?? []) listener(event);
		},
		terminated: () => terminateCount,
		breakNextOkResponse() {
			breakOkResponses += 1;
		}
	};
}

async function createPair() {
	const direct = createDirectClient(wasm);
	const harness = createHarness(async () => direct);
	let factoryCalls = 0;
	const client = await createCanTraceClientForWorker(() => {
		factoryCalls += 1;
		return harness.worker;
	});
	return { direct, harness, client, factoryCalls: () => factoryCalls };
}

describe('createCanTraceClient worker transport', () => {
	it('validates complete limits before creating a worker', async () => {
		let created = false;
		for (const value of [0, -1, 1.5, NaN, Infinity, 0x1_0000_0000, undefined]) {
			await expect(
				createCanTraceClientForWorker(
					() => {
						created = true;
						throw new Error('unexpected worker');
					},
					{ ...DEFAULT_PARSING_LIMITS, maxDbcBytes: value } as ParsingLimits
				)
			).rejects.toThrow('maxDbcBytes must be an integer');
		}
		expect(created).toBe(false);
	});

	it('snapshots limits before boot and rejects oversized inputs before posting or transfer', async () => {
		const limits = { maxDbcBytes: 3, maxTraceInputBytes: 2, maxTraceDataBytes: 17 };
		let received: ParsingLimits | undefined;
		const harness = createHarness(async (policy) => {
			received = policy;
			return createDirectClient(wasm, policy);
		});
		const pending = createCanTraceClientForWorker(() => harness.worker, limits);
		limits.maxDbcBytes = 100;
		const client = await pending;
		try {
			expect(received).toEqual({ maxDbcBytes: 3, maxTraceInputBytes: 2, maxTraceDataBytes: 17 });
			await expect(client.openDbc('😀')).rejects.toThrow('3 byte limit');
			const buffer = new Uint8Array(3).buffer;
			await expect(client.openTrace('asc', buffer)).rejects.toThrow('2 byte limit');
			expect(buffer.byteLength).toBe(3);
			expect(harness.requests).toEqual([]);
			const backing = new Uint8Array(100);
			backing.fill(32, 50, 53);
			await client.openDbc(backing.subarray(50, 53));
			const posted = harness.requests.at(-1);
			if (posted?.method !== 'openDbc') throw new Error('missing DBC request');
			const input = posted.args[0] as Uint8Array;
			expect(input.buffer.byteLength).toBe(3);
			expect(Array.from(input)).toEqual([32, 32, 32]);
			expect(backing.byteLength).toBe(100);
		} finally {
			await client.close();
		}
	});
	it('rejects a non-ArrayBuffer trace input without posting a request', async () => {
		const { harness, client } = await createPair();
		const view = new Uint8Array([1, 2, 3]);
		await expect(client.openTrace('asc', view as unknown as ArrayBuffer)).rejects.toThrow(
			'exact ArrayBuffer'
		);
		expect(view.byteLength).toBe(3);
		expect(harness.requests).toHaveLength(0);
		await client.close();
	});

	it('settles an open queued before close without further worker requests', async () => {
		const { client } = await createPair();
		const openPromise = client.openTrace('asc', asc());
		const closePromise = client.close();
		const opened = await openPromise;
		await closePromise;

		await client.closeTrace(opened.handle);
		await expect(client.getMf4SignalValues(opened.handle, 0)).rejects.toThrow('client is closed');
		expect(opened.metadata.validMessageCount).toBe(1);
	});

	it('treats a worker error as fatal: rejects pending and future work, never restarts', async () => {
		const { client, harness, factoryCalls } = await createPair();
		const pending = client.openTrace('asc', asc());
		harness.emit('error', { message: 'boom' });
		await expect(pending).rejects.toThrow('worker crashed: boom');
		await expect(client.openDbc('x')).rejects.toThrow('worker crashed: boom');
		expect(harness.terminated()).toBeGreaterThan(0);

		await client.close();
		expect(factoryCalls()).toBe(1);
	});

	it('treats messageerror as fatal', async () => {
		const { harness, client } = await createPair();
		harness.emit('messageerror');
		await expect(client.openDbc('x')).rejects.toThrow('worker message failed to deserialize');
		expect(harness.terminated()).toBe(1);
		await client.close();
	});

	it('rejects client creation when worker boot fails and terminates the worker', async () => {
		const harness = createHarness(async () => {
			throw new Error('wasm 404');
		});
		await expect(createCanTraceClientForWorker(() => harness.worker)).rejects.toThrow('wasm 404');
		expect(harness.terminated()).toBe(1);
	});

	it('frees the worker-side trace when response shaping fails', async () => {
		const { direct, harness, client } = await createPair();
		const close = vi.spyOn(direct, 'closeTrace');
		harness.breakNextOkResponse();
		await expect(client.openTrace('asc', asc())).rejects.toThrow('could not clone response');
		expect(close).toHaveBeenCalledOnce();

		const opened = await client.openTrace('asc', asc());
		expect(opened.metadata.validMessageCount).toBe(1);
		await client.close();
	});
});
