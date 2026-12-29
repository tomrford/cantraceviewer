# DBC library and signal selection

Save DBC files in this browser, find signals in their message trees and select decoded series.

## Sub-features

- `library.import`: single/multiple files, persistence and feedback.
- `library.delete`: remove a disposable import.
- `signals.search`: signal/message/CAN-ID, empty/cleared results.
- `signals.expand`: DBC/message toggles and restoration after search.
- `signals.select`: decode feedback and selected-only filtering.
- `signals.availability`: unavailable definitions remain discoverable and can be hidden.

## How to get to it (user POV)

- `Open signal selector`, Cmd/Ctrl+/ or palette `Signal selector`.
- `Add DBC` inside it; filter, group expand controls and `Plot …` checkboxes.
- Public `search_signals` and `set_signal_selection` tools.

## Driving it with Browser

Preconditions: demo trace loaded; no pre-existing same-name demo DBC.

- **Import:** click `Open signal selector`; wait for chooser before `Add DBC`; load demo DBC and observe group. Check whether the file input/chooser supports multiple files before selecting them. Reload/reopen to prove saved library, then reload trace for selection.
- **Search:** fill `Filter signals...` with `vehicle_speed`; capture PowertrainStatus and the result option’s full label and plot state. Repeat with message name, CAN-ID `120`, nonsense term and cleared query; record actual search convention.
- **Keyboard search:** open with Cmd/Ctrl+/ or choose Signal selector in Cmd/Ctrl+K. Check search has focus. Type `PowertrainStatus`, use Down/Up and check the highlighted option and result count. Enter toggles it and selects the query for replacement. Escape closes the panel. Reopen and check the query is retained. With several screens of results, navigate beyond the first screen, close and reopen. Check the highlighted option is visible and Enter toggles that exact signal.
- **Expand:** click observed `Collapse agentic-demo`/`Expand agentic-demo` and `Collapse PowertrainStatus`/`Expand PowertrainStatus`, including any source suffix. A text search or selected-only filter shows a flat list of matching signals. Clear both to check that browsing resumes at the earlier expansion and scroll position. Hiding unavailable signals alone preserves manual expansion.
- **Select:** click the observed `vehicle_speed` option in search or its `Plot …` checkbox in the tree. Wait for `Decoding signal` to disappear or record error. Close with `Close signal selector`; require legend entry and rendered series on the active backend. Reopen, toggle `Show selected DBC signals only`/`Show all DBC signals`, check contents. Deselect and require removal from legend/tool selection.
- **Availability:** load `wasm/tests/fixtures/signal-availability.asc` and `signal-availability.dbc`; inspect unavailable rows and their reasons. Toggle `Hide unavailable signals`/`Show unavailable signals` and require the corresponding rows to disappear/reappear without changing selection. Record the actual full labels before acting.
- **Tools:** discover the current tools. Use `snapshot` or `query` to locate the selector and search control. Open the selector with `act` using `setOpen` and `true`. With the panel open send `{"steps":[{"ref":"Search","action":"setQuery","args":["vehicle_speed"]}]}` to `act`. Verify the visible query and matching option. Separately call `search_signals` with `{"query":"vehicle_speed"}`, then `set_signal_selection` with `signals` containing the returned key and `selected: true`. Check the option’s plotted state and legend.
- **Delete:** use `Delete agentic-demo` only for this run's import. Reload/reopen to prove absence; preserve pre-existing files.

## Gotchas

- Both views are virtualised; absent rows may be collapsed/offscreen. Filter, expand or scroll before assuming removal.
- The selected option is the keyboard target. Verify plotted state using its accessible name or the legend. In the tree check the checkbox state.
- Keys/labels can include file/message/source qualifiers; discover rather than guess or reuse across sessions.
- Saved DBCs outlive tabs; a new tab does not isolate persistence tests.
