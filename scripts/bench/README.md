# Benchmark trace opening and decoding

From the repository root, use the [development toolchain](../../README.md#development) and an installed Chromium or Chrome executable. Run builds serially within each checkout.

```sh
nix develop -c bun install --frozen-lockfile
export CHROMIUM=/usr/bin/chromium  # substitute your absolute executable path
nix develop -c bun run bench:trace > ../baseline.json
```

Alternatively, run `nix develop -c bun x playwright-core install chromium --only-shell` once and leave `CHROMIUM` unset. The benchmark builds core JS with the checked-in release Wasm. After Rust edits, run `nix develop -c bun run wasm:build:release` before benchmarking and check the result with `nix develop -c bun run wasm:check:bundle`.

The command writes JSON to stdout and progress to stderr. It runs three trials by default. Set `TRIALS=1` for a smoke run. Each trial rotates the order of Node direct, Chromium direct and the packaged Chromium Worker. Each observation gets a fresh Node process or browser context. The browser process is reused. A loopback server supplies the modules and current trace. Generated inputs stay in memory.

## Compare two revisions

1. Save a baseline as above. Repeat on the candidate with the same command and redirect to `../candidate.json`. Use the same machine, Node, Chromium and trial count. Alternate the two revisions for consequential decisions. Keep outputs outside the checkout so they don't set `dirty`.
2. Check the commit, core version, Wasm hash and dirty flag. Match `benchmarkSha256`, trace and DBC hashes, signal order and sources between runs. Verify matching sample counts and output bytes before comparing times. The runner rejects invalid frame counts, incorrect source counts, wrong fixture spot values and incorrect generated samples.
3. Compare each workload and mode separately. This optional `jq` example prints the median open-through-first and median of the per-trial repeat medians in milliseconds for odd trial counts.

```sh
jq -r '
  def median: sort | .[length / 2 | floor];
  .commit as $rev | .cases[] | .name as $case |
  .runs | group_by(.mode)[] |
  [$rev, $case, .[0].mode, (map(.openFirstMs) | median),
   (map(.repeatMs | median) | median)] | @tsv
' ../baseline.json ../candidate.json
```

For another implementation, reuse the inputs from `cases.mjs` and the call order in `measure.mjs`. Keep the same transfer and output contracts. Check matching timestamps and values, record the candidate build and flag unsupported workloads or missing memory metrics. Treat tiny fixtures as correctness controls. Shared machines can produce large timing swings.

## Reading the results

- `openMs` includes parsing, eager source indexing and catalogue return. `firstMs` measures the first signal alone. `openFirstMs` measures both together. `openAllMs` continues through all requested signals in sequence, retaining the arrays. `repeatMs` times five more decodes of the first signal on the same handles.
- Worker timings include RPC and transfers. Input generation and loading, Wasm initialization, Worker startup, DBC opening, result checks and rendering are outside the timers.
- `firstOutputBytes` counts the timestamp and value views for one signal. `outputBytes` totals both views for each distinct signal once, excluding repeats and metadata.
- `wasmLinearHighWaterPages` reads the executing realm's cached wasm-bindgen instance after the timed calls. Each 65,536-byte page contributes to grow-only linear memory, including spare capacity. This cannot measure live heap, JS buffers or total RAM.
- Demo and source-selection ASC and native MF4 exercise checked-in inputs. Native MF4 has three samples and zero raw frames. Generated 100k and 1M ASC cases include ordered and seeded shuffled frames, one selected ID among 512, eight sources (Rx and Tx across four channels) and eight byte signals from one dense message.
