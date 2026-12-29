# CAN Trace Viewer

[Open CAN Trace Viewer](https://cantraceviewer.com)

CAN Trace Viewer is a focused browser-based plotter for ASC, PCAN TRC 1.x/2.x, BLF, and MF4 vehicle data. Add DBC files to decode raw CAN frames, or select native measurement channels already decoded in an MF4 file. Inspect them together on a shared time axis. Your files stay on your device, with no upload, account, or subscription.

I built this for all those times I wanted to "just see quickly what the 3 or 4 important signals were doing". I did not want to wait minutes for a large, slow, licence-requiring automotive desktop app to open. This is the convenient alternative I wanted for most of my trace work, not another desktop-grade graphing tool.

The app is free and open source. It is a purely static site on Cloudflare Workers, so it costs me nothing to host. Feature requests are welcome, but I cannot promise to add everything. Keeping it focused is the point.

Use Cmd/Ctrl+/ to search signals by name, message or CAN ID. Move through matches with the arrow keys, press Enter to add or remove the highlighted signal, then type to replace the search. Escape closes the selector. Cmd/Ctrl+K searches commands.

Trace files and decoded series stay in memory for the current browser session. Saved DBC files stay in IndexedDB and display preferences stay in localStorage on the current device, so you can reuse them between sessions. DBC files embedded in MF4 traces are temporary and disappear with the trace. Trace files can be up to 500 MiB. Each DBC file can be up to 5 MiB; for a DBC embedded in an MF4 trace, the limit applies after decompression.

[Request a feature or report a file-size problem in GitHub issues](https://github.com/tomrford/cantraceviewer/issues).

See the [parser reference](src/core/README.md) for parsing limits, raw source selection and DBC diagnostics.

## Offline use

On your first online visit, the viewer downloads the app and demo in the background. Once Settings shows “Available offline”, you can refresh or reopen [cantraceviewer.com](https://cantraceviewer.com) without a connection in the same browser profile. A saved HTML file won’t work. If the browser clears site data or evicts the cached files, visit online again.

Updates download in the background. Close all viewer tabs when you finish working, then reopen the app to use a downloaded update. This keeps an open trace on one version of the app.

## Browser tools

WebMCP requires HTTPS or localhost and a browser with `document.modelContext` enabled. In Chromium, check `chrome://flags/#enable-webmcp-testing`. Load files through the visible controls.

UI SDK provides `snapshot` and `query` to find controls and `act` to operate them. For example, send `{"steps":[{"ref":"Zoom to full extent","action":"press"}]}` to `act` to reset all axes. File loading, deletion and persistent data reset stay manual.

The trace tools search and select signals, arrange axes, set exact time windows and crosshairs, and inspect held samples. `set_time_window` takes both `startMs` and `endMs` and preserves Y zoom. Inspection returns the latest sample at or before each time. Decoded arrays stay in the tab.

## Development

The app uses the checked-in WASM bundle, so deployment needs no Rust toolchain. After changing Rust, run `nix develop -c bun run wasm:build:release` and commit the generated bundle with the source.

Use [Nix](https://nixos.org/download/) with flakes enabled for the development toolchain:

```sh
nix develop -c bun install --frozen-lockfile
nix develop -c bun run dev
```

Run `nix develop -c bun run validate` before submitting changes. This checks the committed bundle against a fresh release build. Run builds serially within a checkout because they share generated outputs.

For plot rendering and interactions, follow the [browser verification recipes](.agents/skills/verify-cantraceviewer/SKILL.md).

For repeatable direct and browser Worker timings, see the [trace benchmark](scripts/bench/README.md).
