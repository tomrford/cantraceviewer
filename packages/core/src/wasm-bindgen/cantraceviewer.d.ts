/* tslint:disable */
/* eslint-disable */

export class Dbc {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    catalog(): any;
    decodeSignal(trace: Trace, can_id: number, is_extended: boolean, size_bytes: number, signal_name: string, channel?: number | null, direction?: string | null): Float64Array;
    static parse(input: Uint8Array | number[]): Dbc;
    warnings(): any;
}

export class Trace {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    decodeMf4Signal(signal_id: number): Float64Array;
    mf4Catalog(): any;
    mf4EmbeddedDbcBytes(index: number): Uint8Array;
    mf4EmbeddedDbcs(): any;
    mf4Warnings(): any;
    static parseAsc(input: Uint8Array | number[]): Trace;
    static parseBlf(input: Uint8Array | number[], max_data_bytes: number): Trace;
    static parseMf4(input: Uint8Array | number[], max_dbc_bytes: number, max_data_bytes: number): Trace;
    static parseTrc(input: Uint8Array | number[]): Trace;
    rawMessages(): any;
    readonly durationNs: number | undefined;
    readonly hasRawFrames: boolean;
    readonly measurementStartMs: number | undefined;
    readonly skippedLineCount: number;
    readonly validMessageCount: number;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_dbc_free: (a: number, b: number) => void;
    readonly __wbg_trace_free: (a: number, b: number) => void;
    readonly dbc_catalog: (a: number) => [number, number, number];
    readonly dbc_decodeSignal: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => [number, number, number, number];
    readonly dbc_parse: (a: number, b: number) => [number, number, number];
    readonly dbc_warnings: (a: number) => [number, number, number];
    readonly trace_decodeMf4Signal: (a: number, b: number) => [number, number, number, number];
    readonly trace_durationNs: (a: number) => [number, number];
    readonly trace_hasRawFrames: (a: number) => number;
    readonly trace_measurementStartMs: (a: number) => [number, number];
    readonly trace_mf4Catalog: (a: number) => [number, number, number];
    readonly trace_mf4EmbeddedDbcBytes: (a: number, b: number) => [number, number, number, number];
    readonly trace_mf4EmbeddedDbcs: (a: number) => [number, number, number];
    readonly trace_mf4Warnings: (a: number) => [number, number, number];
    readonly trace_parseAsc: (a: number, b: number) => [number, number, number];
    readonly trace_parseBlf: (a: number, b: number, c: number) => [number, number, number];
    readonly trace_parseMf4: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly trace_parseTrc: (a: number, b: number) => [number, number, number];
    readonly trace_rawMessages: (a: number) => [number, number, number];
    readonly trace_skippedLineCount: (a: number) => number;
    readonly trace_validMessageCount: (a: number) => number;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
