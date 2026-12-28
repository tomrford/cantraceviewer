import {
	axisGutterOffset,
	axisTicks,
	axisTicksAtRatios,
	Y_AXIS_GUTTER
} from '@/lib/plot/plot-axis-layout';
import { formatAxisValue } from '@/lib/plot/signal-plot-data';
import { PRIMARY_Y_AXIS_ID } from '@/lib/plot/y-axis';
import { useAppStore } from '@/store/store';

// Seven 12px monospace glyphs fit between the gutter edge and the tick inset.
const TICK_CHARS = 7;

/** Y-axis gutters with tick labels; secondary axes put their ticks at the primary tick ratios. */
export function SignalPlotAxes() {
	const axes = useAppStore((s) => s.plotModel.gutterAxes);
	const numbered = useAppStore((s) => s.plotModel.axes.length > 1);
	const grid = useAppStore((s) => s.plotModel.grid);
	const ranges = useAppStore((s) => s.axisRanges);

	const primaryTicks = axisTicks(ranges.get(PRIMARY_Y_AXIS_ID) ?? null);
	const ratios = primaryTicks.map((tick) => tick.ratio);

	return (
		<div className="pointer-events-none absolute inset-0 z-20">
			{axes.map((axis, position) => {
				const ticks =
					axis.id === PRIMARY_Y_AXIS_ID
						? primaryTicks
						: axisTicksAtRatios(ranges.get(axis.id) ?? null, ratios);
				const step = ticks.length > 1 ? ticks[0].value - ticks[1].value : 0;
				return (
					<div
						key={axis.id}
						className="absolute"
						style={{
							left: axisGutterOffset(position, axes.length),
							width: Y_AXIS_GUTTER,
							top: grid.top,
							bottom: grid.bottom
						}}
					>
						<span className="absolute inset-y-0 right-0 border-r border-border" />
						{ticks.map((tick) => {
							const text = formatAxisValue(tick.value, step);
							return (
								text !== null && (
									<span
										key={tick.ratio}
										className="absolute right-2.5 origin-right -translate-y-1/2 font-mono text-xs leading-none whitespace-nowrap text-muted-foreground tabular-nums"
										style={{
											top: `${tick.ratio * 100}%`,
											transform:
												text.length > TICK_CHARS ? `scaleX(${TICK_CHARS / text.length})` : undefined
										}}
									>
										{text}
									</span>
								)
							);
						})}
						{numbered && (
							<span
								className="absolute top-full right-2.5 mt-2 rounded-sm bg-muted-foreground px-1 font-mono text-[0.625rem] leading-4 font-semibold text-background"
								title={axis.label}
							>
								Y{axis.index + 1}
							</span>
						)}
					</div>
				);
			})}
		</div>
	);
}
