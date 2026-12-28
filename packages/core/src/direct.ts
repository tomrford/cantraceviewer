/// <reference lib="dom" />

import { createHandleRegistry } from './handles.ts';
import { assertByteLimit, dbcBytes, type ParsingLimits, snapshotLimits } from './limits.ts';
import type { DirectClient } from './protocol.ts';
import type {
	DbcDiagnostic,
	DecodedSignalSeries,
	EmbeddedDbc,
	Mf4SignalCatalog,
	ParsedDbc,
	RawMessage,
	TraceMetadata,
	TraceType
} from './types.ts';
import { Dbc as WasmDbc, initSync, Trace as WasmTrace } from './wasm-bindgen/cantraceviewer.js';

export type * from './types.ts';
export type { DirectClient } from './protocol.ts';
export { DEFAULT_PARSING_LIMITS, type ParsingLimits } from './limits.ts';

/** Compilation of bytes is synchronous. */
export type DirectWasmInput = BufferSource | WebAssembly.Module;

export const wasmUrl = new URL('./wasm-bindgen/cantraceviewer_bg.wasm', import.meta.url);

/**
 * Initializes WASM once per JavaScript realm; later clients ignore their input and reuse it.
 * Each client owns its handles. Load the bytes before calling.
 */
export function createDirectClient(
	wasm: DirectWasmInput,
	inputLimits?: ParsingLimits
): DirectClient {
	const limits = snapshotLimits(inputLimits);
	initWasm(wasm);

	const handles = createHandleRegistry<{ dbc: WasmDbc; trace: WasmTrace }>();
	let clientClosed = false;

	function assertClientOpen(): void {
		if (clientClosed) throw new Error('client is closed');
	}

	return {
		openDbc(input) {
			assertClientOpen();
			const dbc = WasmDbc.parse(dbcBytes(input, limits.maxDbcBytes));
			try {
				const catalog: ParsedDbc = dbc.catalog();
				const warnings: DbcDiagnostic[] = dbc.warnings();
				return { handle: handles.issue('dbc', dbc), catalog, warnings };
			} catch (error) {
				dbc.free();
				throw error;
			}
		},
		closeDbc(handle) {
			freeHandle(handles.release('dbc', handle));
		},
		openTrace(traceType, bytes) {
			assertClientOpen();
			assertByteLimit(bytes.byteLength, limits.maxTraceInputBytes, 'Trace input');
			const trace = parseTrace(traceType, bytes, limits);
			try {
				const metadata: TraceMetadata = {
					rawMessages: trace.rawMessages() as RawMessage[],
					measurementStartMs: trace.measurementStartMs ?? null,
					validMessageCount: trace.validMessageCount,
					skippedLineCount: trace.skippedLineCount,
					durationNs: trace.durationNs ?? null
				};
				const isMf4 = traceType === 'mf4';
				const hasRawFrames = trace.hasRawFrames;
				const mf4Catalog: Mf4SignalCatalog | null = isMf4 ? trace.mf4Catalog() : null;
				const embeddedDbcs: EmbeddedDbc[] = isMf4
					? (trace.mf4EmbeddedDbcs() as Pick<EmbeddedDbc, 'name'>[]).map((dbc, index) => ({
							name: dbc.name,
							bytes: trace.mf4EmbeddedDbcBytes(index)
						}))
					: [];
				const warnings: string[] = isMf4 ? trace.mf4Warnings() : [];
				return {
					handle: handles.issue('trace', trace),
					metadata,
					hasRawFrames,
					mf4Catalog,
					embeddedDbcs,
					warnings
				};
			} catch (error) {
				trace.free();
				throw error;
			}
		},
		closeTrace(handle) {
			freeHandle(handles.release('trace', handle));
		},
		getSignalValues(dbcHandle, traceHandle, messageIdentity, signalName, source) {
			assertClientOpen();
			const { canId, isExtended, sizeBytes } = messageIdentity;
			if (
				typeof isExtended !== 'boolean' ||
				!Number.isInteger(canId) ||
				canId < 0 ||
				canId > (isExtended ? 0x1fffffff : 0x7ff) ||
				!Number.isInteger(sizeBytes) ||
				sizeBytes < 0 ||
				sizeBytes > 0xffff
			)
				throw new Error('Invalid CAN message identity');
			const dbc = handles.payload('dbc', dbcHandle);
			const trace = handles.payload('trace', traceHandle);
			if (
				source &&
				source.channel !== null &&
				(!Number.isInteger(source.channel) || source.channel < 1 || source.channel > 65535)
			) {
				throw new Error('Invalid raw source: channel must be null or 1–65535');
			}
			if (source && !['unknown', 'rx', 'tx'].includes(source.direction)) {
				throw new Error('Invalid raw source: direction must be unknown, rx, or tx');
			}
			return unpackSeries(
				dbc.decodeSignal(
					trace,
					canId,
					isExtended,
					sizeBytes,
					signalName,
					source?.channel ?? undefined,
					source?.direction
				)
			);
		},
		getMf4SignalValues(traceHandle, signalId) {
			assertClientOpen();
			const trace = handles.payload('trace', traceHandle);
			if (!Number.isInteger(signalId) || signalId < 0 || signalId > 0xffffffff)
				throw new Error('Invalid MF4 signal ID');
			return unpackSeries(trace.decodeMf4Signal(signalId));
		},
		close() {
			if (clientClosed) return;
			clientClosed = true;
			let firstError: unknown;
			for (const payload of handles.releaseAll()) {
				try {
					freeHandle(payload);
				} catch (error) {
					firstError ??= error;
				}
			}
			if (firstError) throw firstError;
		}
	};
}

function freeHandle(payload: WasmDbc | WasmTrace | null): void {
	payload?.free();
}

function parseTrace(traceType: TraceType, bytes: Uint8Array, limits: ParsingLimits): WasmTrace {
	switch (traceType) {
		case 'asc':
			return WasmTrace.parseAsc(bytes);
		case 'trc':
			return WasmTrace.parseTrc(bytes);
		case 'blf':
			return WasmTrace.parseBlf(bytes, limits.maxTraceDataBytes);
		case 'mf4':
			return WasmTrace.parseMf4(bytes, limits.maxDbcBytes, limits.maxTraceDataBytes);
	}
}

function unpackSeries(packed: Float64Array): DecodedSignalSeries {
	const count = packed.length / 2;
	return {
		timesMs: packed.subarray(0, count),
		values: packed.subarray(count)
	};
}

function initWasm(wasm: DirectWasmInput): void {
	try {
		initSync({ module: wasm });
	} catch (error) {
		if (error instanceof WebAssembly.RuntimeError) {
			throw new Error(`WebAssembly execution failed: ${error.message}`, { cause: error });
		}
		if (error instanceof WebAssembly.CompileError || error instanceof WebAssembly.LinkError) {
			throw new Error(`WebAssembly failed to load: ${error.message}`, { cause: error });
		}
		throw error;
	}
}
