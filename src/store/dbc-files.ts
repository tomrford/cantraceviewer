import { isDbcFileName } from '@/lib/dbc-file-types';
import {
	deleteStoredDbc,
	listStoredDbcs,
	putStoredDbcs,
	resetStoredDbcs,
	type StoredDbc,
	storedDbcId
} from '@/lib/dbc-library';
import { assertFileSizeWithinLimit, DBC_MAX_FILE_BYTES } from '@/lib/file-limits';
import { closeDbc, closeTrace, openDbc } from '@/lib/wasm';
import type { DbcFileEntry, TraceFileEntry } from '@/store/derive';
import { appStore, update } from '@/store/store';

let libraryOperation = Promise.resolve();

export function addDbcFiles(files: Iterable<File>): Promise<void> {
	return runLibraryOperation(() => importFiles(files));
}

export async function removeDbcFile(id: string): Promise<void> {
	const entry = appStore.getState().dbcFiles.find((file) => file.id === id);
	if (!entry) return;

	update({ dbcFiles: appStore.getState().dbcFiles.filter((file) => file.id !== id) });
	await closeDbc(entry.handle);
	if (entry.origin === 'library') await deleteStoredDbc(entry.id);
}

export async function clearDbcFiles(): Promise<void> {
	const removed = appStore.getState().dbcFiles;
	update({ dbcFiles: [] });
	await closeEntries(removed);
}

export function resetDbcLibrary(): Promise<void> {
	return runLibraryOperation(async () => {
		update({ dbcError: null, hasLoadedLibrary: true });
		// DBCs embedded in the open trace are not saved, so they stay with it.
		const { dbcFiles } = appStore.getState();
		update({ dbcFiles: dbcFiles.filter((file) => file.origin !== 'library') });
		await closeEntries(dbcFiles.filter((file) => file.origin === 'library'));
		await resetStoredDbcs();
	});
}

export function clearDbcError(): void {
	update({ dbcError: null });
}

export function loadDbcLibrary(): Promise<void> {
	const { hasLoadedLibrary, dbcLoading } = appStore.getState();
	if (hasLoadedLibrary || dbcLoading) return Promise.resolve();
	return runLibraryOperation(readLibrary);
}

async function importFiles(files: Iterable<File>): Promise<void> {
	update({ dbcError: null });
	const stored: StoredDbc[] = [];
	const entries: DbcFileEntry[] = [];
	const seenIds = new Set(appStore.getState().dbcFiles.map((file) => file.id));

	try {
		for (const file of files) {
			const dbc = await storedFile(file);
			if (seenIds.has(dbc.id)) continue;

			seenIds.add(dbc.id);
			entries.push(await openStoredDbc(dbc));
			stored.push(dbc);
		}

		if (entries.length > 0) {
			await putStoredDbcs(stored);
			update({ dbcFiles: [...appStore.getState().dbcFiles, ...entries] });
		}
	} catch (error) {
		await closeEntries(entries);
		update({ dbcError: error instanceof Error ? error.message : 'DBC load failed' });
	}
}

export function replaceTrace(trace: TraceFileEntry): Promise<void> {
	return runLibraryOperation(async () => {
		const entries: DbcFileEntry[] = [];
		let dbcError = null;
		try {
			for (const [index, dbc] of trace.embeddedDbcs.entries()) {
				const stored = { id: `mf4:${trace.id}:${index}`, name: dbc.name, bytes: dbc.bytes };
				entries.push(await openStoredDbc(stored, 'mf4'));
			}
		} catch (error) {
			await closeEntries(entries);
			entries.length = 0;
			dbcError = error instanceof Error ? error.message : 'Embedded DBC load failed';
		}

		const { trace: previous, dbcFiles } = appStore.getState();
		const removed = dbcFiles.filter((file) => file.origin === 'mf4');
		const { selected, axisIds, axisAssignment } = appStore.getInitialState();
		update({
			trace,
			selected,
			axisIds,
			axisAssignment,
			dbcError,
			dbcFiles:
				removed.length || entries.length
					? [...dbcFiles.filter((file) => file.origin === 'library'), ...entries]
					: dbcFiles
		});

		await Promise.all([previous && closeTrace(previous.handle), closeEntries(removed)]);
	});
}

async function readLibrary(): Promise<void> {
	update({ dbcError: null });

	const candidates: DbcFileEntry[] = [];
	const failures: string[] = [];
	const transient = () => appStore.getState().dbcFiles.filter((file) => file.origin === 'mf4');
	try {
		for (const dbc of await listStoredDbcs()) {
			try {
				candidates.push(await openStoredDbc(dbc));
			} catch (error) {
				failures.push(error instanceof Error ? error.message : `${dbc.name}: DBC load failed`);
			}
		}

		update({
			dbcFiles: [...candidates, ...transient()],
			dbcError: failures.length > 0 ? failures.join('\n') : null
		});
	} catch {
		await closeEntries(candidates);
		update({ dbcFiles: transient(), dbcError: 'Saved DBC library could not be read.' });
	} finally {
		update({ hasLoadedLibrary: true });
	}
}

// Order reads, imports and resets, including persistent writes and newer trace DBCs.
// Keep the loading gate held until the last queued operation has finished.
function runLibraryOperation(action: () => Promise<void>): Promise<void> {
	update({ dbcLoading: true });
	const operation = libraryOperation.then(action, action);
	libraryOperation = operation;
	return operation.finally(() => {
		if (libraryOperation === operation) update({ dbcLoading: false });
	});
}

async function storedFile(file: File): Promise<StoredDbc> {
	if (!isDbcFileName(file.name)) throw new Error('Unsupported DBC file type. Open .dbc.');
	assertFileSizeWithinLimit(file, DBC_MAX_FILE_BYTES, 'DBC');

	const bytes = new Uint8Array(await file.arrayBuffer());
	return { id: await storedDbcId(bytes), name: file.name, bytes };
}

async function openStoredDbc(
	dbc: StoredDbc,
	origin: DbcFileEntry['origin'] = 'library'
): Promise<DbcFileEntry> {
	const { handle, catalog, warnings } = await openDbc(dbc.bytes ?? dbc.text).catch((error) => {
		throw new Error(`${dbc.name}: ${error instanceof Error ? error.message : 'DBC load failed'}`);
	});

	return { id: dbc.id, name: dbc.name, handle, catalog, warnings, origin };
}

async function closeEntries(entries: DbcFileEntry[]): Promise<void> {
	await Promise.all(entries.map((entry) => closeDbc(entry.handle)));
}
