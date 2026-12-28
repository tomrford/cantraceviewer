import type { ChartGPUInstance, ChartGPUOptions, ThemeConfig } from 'chartgpu';

import { AXIS_FONT_SIZE, Y_TICK_COUNT } from '@/lib/plot/plot-axis-layout';
import { checkWebGpuSupport, type PlotBackend, type PlotFrame } from '@/lib/plot/plot-backend';
import { SIGNAL_COLORS } from '@/lib/plot/plot-colors';
import { emptyAxisSeries, type PlotSeriesConfig, plotSeriesForViews } from '@/lib/plot/plot-series';
import type { PlotTheme } from '@/lib/plot/plot-theme';
import type { PlotAxisRange } from '@/lib/plot/plot-viewport';
import { formatAxisTime, type WindowedSignalView } from '@/lib/plot/signal-plot-data';
import { PRIMARY_Y_AXIS_ID, type YAxisId } from '@/lib/plot/y-axis';
import { appStore } from '@/store/store';

/** Fetches the ChartGPU chunk only when WebGPU is actually usable. */
export function preloadWebGpuBackend(): void {
	const known = appStore.getState().plotRenderer;
	if (known?.kind === 'canvas') return;
	if (known?.kind === 'webgpu') {
		void import('chartgpu').catch(() => undefined);
		return;
	}
	void checkWebGpuSupport().then((support) => {
		if (support.ok) void import('chartgpu').catch(() => undefined);
	});
}

// ChartGPU packs Y into float32. Keep the visible values near zero using a multiple
// of the 1–2–5 tick step, coarse enough to reuse buffers across small pans.
function yOrigin({ min, max }: PlotAxisRange): number {
	const span = max - min;
	const stride = 10 ** (Math.floor(Math.log10(span)) + 2);
	const origin = Math.round((min + span / 2) / stride) * stride;
	return Number.isFinite(origin) ? origin : 0;
}

export async function createWebGpuBackend(
	surface: HTMLElement,
	initialFrame: PlotFrame,
	isDisposed?: () => boolean
): Promise<PlotBackend | null> {
	const mod = await import('chartgpu');
	if (isDisposed?.()) return null;
	let themeCache: { source: PlotTheme; config: ThemeConfig } | null = null;
	let seriesCache: {
		views: readonly WindowedSignalView[];
		axisIdByKey: ReadonlyMap<string, YAxisId>;
		origins: Map<YAxisId, number>;
		series: PlotSeriesConfig[];
	} | null = null;

	function toOptions(frame: PlotFrame): ChartGPUOptions {
		if (themeCache?.source !== frame.theme) {
			themeCache = { source: frame.theme, config: chartTheme(frame.theme) };
		}
		const origins = new Map<YAxisId, number>();
		for (const [id, range] of frame.axisRanges) origins.set(id, yOrigin(range));
		if (
			seriesCache?.views !== frame.views ||
			seriesCache.axisIdByKey !== frame.axisIdByKey ||
			frame.axes.some(({ id }) => origins.get(id) !== seriesCache?.origins.get(id))
		) {
			const series = plotSeriesForViews(
				frame.views,
				(view) => frame.axisIdByKey.get(view.signal.key) ?? PRIMARY_Y_AXIS_ID,
				origins
			);
			seriesCache = {
				views: frame.views,
				axisIdByKey: frame.axisIdByKey,
				origins,
				series: series.length > 0 ? series : [emptyAxisSeries(PRIMARY_Y_AXIS_ID)]
			};
		}
		return chartOptions(themeCache.config, frame, seriesCache.series, origins);
	}

	const chart: ChartGPUInstance = await mod.ChartGPU.create(surface, toOptions(initialFrame));
	if (isDisposed?.()) {
		chart.dispose();
		return null;
	}
	let disposed = false;

	return {
		kind: 'webgpu',
		render(frame) {
			if (!disposed) chart.setOption(toOptions(frame));
		},
		resize() {
			if (!disposed) chart.resize();
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			chart.dispose();
		}
	};
}

function chartTheme(theme: PlotTheme): ThemeConfig {
	return {
		backgroundColor: theme.background,
		textColor: theme.text,
		axisLineColor: theme.axisLine,
		axisTickColor: theme.axisTick,
		gridLineColor: theme.gridLine,
		colorPalette: SIGNAL_COLORS,
		fontFamily: theme.fontFamily,
		fontSize: AXIS_FONT_SIZE
	};
}

function chartOptions(
	theme: ThemeConfig,
	frame: PlotFrame,
	series: PlotSeriesConfig[],
	origins: ReadonlyMap<YAxisId, number>
): ChartGPUOptions {
	const time = frame.timeFormat;
	return {
		performance: { lod: 'strict' },
		theme,
		grid: frame.grid,
		gridLines: { color: frame.theme.gridLine, opacity: 1 },
		xAxis: {
			type: 'time',
			min: frame.xRange?.min,
			max: frame.xRange?.max,
			tickFormatter: (value) => formatAxisTime(value, time)
		},
		axes: {
			y: frame.axes.map(({ id }) => {
				const range = frame.axisRanges.get(id);
				const origin = origins.get(id) ?? 0;
				return {
					id,
					type: 'value' as const,
					position: 'left' as const,
					min: range && range.min - origin,
					max: range && range.max - origin,
					tickCount: Y_TICK_COUNT,
					tickFormatter: () => null
				};
			})
		},
		legend: { show: false },
		tooltip: { show: false },
		animation: false,
		palette: SIGNAL_COLORS,
		annotations: [],
		series
	};
}
