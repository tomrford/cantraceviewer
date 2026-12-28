import { assertFileSizeWithinLimit, TRACE_MAX_FILE_BYTES } from '@/lib/file-limits';
import { TRACE_FILE_DESCRIPTION, traceTypeForFileName } from '@/lib/trace-file-types';
import { openTrace } from '@/lib/wasm';
import { replaceTrace } from '@/store/dbc-files';
import type { TraceFileEntry } from '@/store/derive';
import { update } from '@/store/store';

let nextTraceId = 1;

export async function loadTraceFile(file: File): Promise<boolean> {
	update({ traceError: null });

	let next: TraceFileEntry;
	try {
		const traceType = traceTypeForFileName(file.name);
		if (traceType === null) {
			throw new Error(`Unsupported trace file type. Open ${TRACE_FILE_DESCRIPTION}.`);
		}
		assertFileSizeWithinLimit(file, TRACE_MAX_FILE_BYTES, 'Trace');

		next = { ...(await openTrace(traceType, await file.arrayBuffer())), id: nextTraceId++, file };
	} catch (error) {
		update({ traceError: error instanceof Error ? error.message : 'Trace load failed' });
		return false;
	}
	await replaceTrace(next);
	return true;
}

export function clearTraceError(): void {
	update({ traceError: null });
}
