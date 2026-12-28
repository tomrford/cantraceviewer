# Crosshairs and numerical inspection

Place C1/C2 and compare held decoded samples (latest sample at or before each time), or inspect explicit times without moving the plot.

## Sub-features

- `inspect.markers`: place/centre/drag/remove/clear.
- `inspect.readout`: C1, C2 and C2 minus C1 values.
- `inspect.times`: bounded held samples, units/labels and distances.

## How to get to it (user POV)

- `Manage crosshairs` → `Place C1`/`Place C2`, then `Centre C1`/`Centre C2`, or `Clear all`.
- 1, 2, C; palette; plot context-menu Crosshairs and marker dragging/removal.
- Legend `Value at C1`, `Value at C2`, `Delta C2 − C1`.
- Public `inspect_at_times`, `set_crosshairs`, `describe_session`.

## Driving it with Browser

Preconditions: demo trace/DBC, selected vehicle_speed, discovered tools for exact times; rendered chart for visual markers.

- **Samples:** inspect `timesMs:[10,110]` with discovered vehicle_speed key. Require sample times 10/110 ms and values 100/123.4 km/h within floating-point tolerance; delta 23.4 if returned. Capture distances. Inspect 90 ms (past the midpoint between 10 and 110 ms) and require the held 10 ms sample (100 km/h, distance 80 ms); inspect before the first sample and require `null` / `-`. Session before/after must retain viewport/markers.
- **UI:** `Manage crosshairs` → `Place C1`, repeat C2. Capture lines and legend choices; switch readouts, drag a marker within an interval to confirm the value holds and across a sample timestamp to confirm it updates, then `Clear all`. Context menu/keys are distinct paths.
- **Position through rescaling:** place C1/C2 at distinct heights and record their timestamps and positions as fractions of the plot area. Move signals between Y axes through the move menu, including emptying and repopulating Y1. Both heights and timestamps must stay unchanged; populated-axis cursor values follow their new scales. Pan vertically until the horizontal cursor lines leave the plot, then pan back and require the original positions and timestamps. Repeat an axis move while the cursors are off-screen before panning back. A cursor placed in a panned view must also leave and return without its position being clamped.
- **Tools:** set `crosshairs:[{id:1,timeMs:10},{id:2,timeMs:110}],readout:"delta"`; require unchanged time window, correct screenshot/session/legend. Inspect without times reads C1/C2 order. Clear with `crosshairs:[]` and confirm absence.

## Gotchas

- Held samples are the latest sample at or before each query time (`null` / `-` before the first sample); they are not interpolated or simultaneous across signals. Preserve timestamps, distances, units and enum labels.
- Old UI formatting may hide precision; tool numbers do not prove rendered readouts.
- Numerical tools may work without a rendered chart; report visual marker checks blocked separately.
- Never return full decoded arrays to the model.
