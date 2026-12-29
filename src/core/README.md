# Trace parser

Native MF4 channels use the signal ID from the open trace and require no DBC. For unfinalized CANedge logs, recovery can discard an incomplete final record. Check `trace.warnings` and expect ambiguous layouts to fail.

## Parsing limits

The viewer passes [its file limits](../lib/file-limits.ts) to the worker.

| Field                |  Viewer | Scope                                                               |
| -------------------- | ------: | ------------------------------------------------------------------- |
| `maxDbcBytes`        |   5 MiB | Each standalone input and each decompressed embedded DBC attachment |
| `maxTraceInputBytes` | 500 MiB | Each complete ASC, TRC, BLF or MF4 input                            |
| `maxTraceDataBytes`  | 500 MiB | Each MF4 data-group stream or complete BLF object stream            |

Values are bytes; 1 MiB is 1,048,576 bytes. Each value must be an integer from 1 to
4,294,967,295. Partial records, zero, negative, fractional and non-finite values fail before
Worker creation or WASM initialisation. Factories snapshot the values immediately; later caller
mutation cannot change the client. Clients sharing a WASM instance retain independent policies.

DBC byte inputs count the view's `byteLength`, including any BOM. Strings count their UTF-8
encoding as produced by `TextEncoder`, including replacement characters for lone surrogates.
Exact-limit inputs are accepted. Oversized standalone inputs fail before worker messaging or WASM
copying. Trace buffers rejected by preflight stay attached; accepted buffers are still consumed
when parsing later fails.

Check `File.size` against the same policy before `arrayBuffer()` to avoid reading oversized
browser files.

MF4 streams count ordinary and expanded compressed fragments together. Separate data groups
receive separate allowances, reused when their native signals are decoded later. BLF counts
ordinary and expanded compressed container payloads cumulatively, including objects split across
containers. These limits apply before materialisation; compressed output must also match its
declared size. Oversized embedded DBCs are skipped with a warning naming the effective limit,
while malformed compressed DBC attachments selected for materialisation fail the trace load.

These limits do not bound catalogue expansion, all attachments or open files together, decoded
series, allocator overhead or total process memory. Changing the DBC cap leaves both trace caps
unchanged.

## Raw sources

`trace.metadata.rawMessages` lists the distinct raw data-frame identifiers and their
`source: { channel, direction }`. Channels retain the format's one-based number;
`null` means unavailable or unspecified. Direction is `rx`, `tx`, or `unknown`.
The source argument accepts channel numbers 1–65535; each file format defines its
own channel range. Malformed text channel numbers are reported as skipped lines.

Pass a source as the optional fifth argument to `getSignalValues` to decode only
that channel and direction. Omitting it selects the sole source for the requested
CAN identifier and standard/extended status. Multiple sources cause an error;
an absent identifier or explicitly selected absent source returns empty arrays.

```ts
const series = await client.getSignalValues(dbc, trace.handle, message, signal.name, {
	channel: 2,
	direction: 'rx'
});
```

Source identity is separate from DBC payload and frame-format matching. DLC and
per-occurrence CAN FD flags do not split sources. Opening a trace builds its raw
frame index to expose this catalogue; subsequent decoding reuses the index. The
catalogue reports raw traffic presence, not DBC signal availability. Ambiguity is
checked before filtering by payload length, frame format or multiplex activity.

Raw and MF4-native decoded series are chronological. Equal timestamps retain
their order in the source, and trace duration uses the latest timestamp even
when records arrive out of order.

## Handles and lifecycle

DBC and trace handles are opaque and belong to the client that created them. A handle cannot be used with another client. Closing a handle is idempotent. Closing a client invalidates all of its remaining handles.

Worker failure is fatal for that client. Pending and future operations reject, all handles become invalid, and callers must create a new client to recover.

Errors are standard `Error` objects. Their names and messages are diagnostics, not stable values for application branching.

## Transfer semantics

The browser client requires the exact ordinary `ArrayBuffer` containing a trace. After input preflight, the buffer is transferred to the worker and detached immediately, including when parsing later fails. Typed-array views are rejected rather than copied implicitly.

Decoded `timesMs` and `values` are two `Float64Array` views over one exactly sized `ArrayBuffer` transferred from the worker. Transferring that shared buffer elsewhere detaches both views.

The direct client accepts a `Uint8Array` and does not detach it.

## DBC input and diagnostics

The parser accepts `openDbc(input: Uint8Array | string)`. Bytes are decoded in Rust: strip one initial UTF-8 BOM, accept valid UTF-8, otherwise decode the entire remaining input as Windows-1252. Undefined Windows-1252 bytes (81, 8D, 8F, 90 and 9D hex) become U+FFFD. Strings are UTF-8 encoded before using the same parser. Byte views, including Node Buffers and subviews, are copied, never transferred or detached.

MF4 embedded DBCs use the same decoder. Each result includes the attachment name and the original decompressed `bytes`. Pass `bytes` to `openDbc`. Those bytes stay available after closing the trace.

`OpenDbcResult.warnings` is an array of plain `DbcDiagnostic` objects, independent of the handle lifetime. Each contains `category`, `keyword`, `line`, `column`, and `message`. Categories are `unsupported-record`, `dangling-reference`, and `omitted-feature`. Positions identify the start of the record keyword in decoded text: one-based lines and Unicode scalar columns, with tabs counting as one column and the initial BOM excluded. Warnings are ordered by source position and contain no raw source or record contents. Unknown keywords are reported as `unknown`.

Unsupported records (including comments and attributes the viewer does not use), unresolved value attachments, omitted Vector independent-signal containers, and signal definitions requiring transport reassembly produce warnings while retaining the usable catalogue. Namespace keyword declarations and the VERSION, BS*, and BU* headers do not warn. Semicolon records may span lines; quoted contents are never interpreted as definitions. Invalid supported records, unterminated semicolon records, duplicate message identities or signal names, ambiguous value attachments, named signal-type records that could change decoding, and invalid supported signal layouts reject the load. Errors include the record position and keyword; their text is for display, not application branching.

The catalogue includes simple and extended multiplexed signals. Decoding returns only frames matching unsigned raw selector values, including nested selector ranges. `SG_MUL_VAL_` defines the selector and active ranges when present; `mN` supplies the value for simple multiplexing otherwise. Explicit frame formats distinguish classical CAN and CAN FD even when their payload lengths match.

`VFrameFormat` accepts ENUM labels or numeric INT declarations (0/1 classical CAN, 3 J1939, 14/15 CAN FD). Per-message assignments take precedence and conflicting identifiers or lengths reject the load. Compatible defaults apply to remaining messages; empty defaults are unset, and incompatible defaults produce warnings before falling back to extended-message `ProtocolType=J1939` or the identifier/length inference.

J1939 messages expose PGN, source address and priority metadata; decoding still matches the exact CAN identifier and standard/extended status. PGN remapping and transport reassembly are unsupported. Messages exceeding 64 payload bytes, and J1939 messages exceeding 8 bytes, remain catalogue metadata with `rawFrameDecodable: false`. Their signals produce warnings. Callers should inspect warnings even when a catalogue contains no selectable signals.
