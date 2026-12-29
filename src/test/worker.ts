import { afterAll } from 'vitest';

import type { CanTraceClient } from '@/core/client';
import { appStore, update } from '@/store/store';

import { createNodeClient } from './node-client';

export const transport = { client: null as CanTraceClient | null };

export async function createCanTraceClient(limits: Parameters<typeof createNodeClient>[0]) {
	transport.client = await createNodeClient(limits);
	return transport.client;
}

afterAll(async () => {
	await transport.client?.close();
});

export async function clearDbcFiles() {
	const { dbcFiles } = appStore.getState();
	update({ dbcFiles: [] });
	await Promise.all(dbcFiles.map((file) => transport.client!.closeDbc(file.handle)));
}
