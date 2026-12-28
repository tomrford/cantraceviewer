import type { LineSeriesConfig, ScatterSeriesConfig } from 'chartgpu';

import type { WindowedSignalView } from '@/lib/plot/signal-plot-data';
import type { YAxisId } from '@/lib/plot/y-axis';

const EMPTY_SERIES = new Float64Array(0);

function lineSeries(view: WindowedSignalView, yAxis: YAxisId): LineSeriesConfig {
	return {
		type: 'line',
		name: view.signal.label,
		data: { x: view.x, y: view.y },
		yAxis,
		color: view.color,
		lineStyle: { color: view.color, width: 2.5, opacity: 0.95 },
		sampling: 'none'
	};
}

function sampleMarkerSeries(view: WindowedSignalView, yAxis: YAxisId): ScatterSeriesConfig {
	return {
		type: 'scatter',
		name: view.signal.label,
		data: { x: view.x, y: view.y },
		yAxis,
		color: view.color,
		symbolSize: 1.5,
		sampling: 'none'
	};
}

export type PlotSeriesConfig = LineSeriesConfig | ScatterSeriesConfig;

export function plotSeriesForViews(
	views: readonly WindowedSignalView[],
	yAxisFor: (view: WindowedSignalView) => YAxisId,
	origins?: ReadonlyMap<YAxisId, number>
): PlotSeriesConfig[] {
	return views.flatMap((view) => {
		if (view.x.length === 0) return [];
		const yAxis = yAxisFor(view);
		const origin = origins?.get(yAxis) ?? 0;
		const shifted = origin === 0 ? view : { ...view, y: view.y.map((y) => y - origin) };
		const line = lineSeries(shifted, yAxis);
		return view.sampled ? [line] : [line, sampleMarkerSeries(shifted, yAxis)];
	});
}

export function emptyAxisSeries(yAxis: YAxisId): LineSeriesConfig {
	return {
		type: 'line',
		data: { x: EMPTY_SERIES, y: EMPTY_SERIES },
		yAxis,
		visible: false,
		sampling: 'none'
	};
}
