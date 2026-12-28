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

export type YTransform = { origin: number; scale: number };
export const IDENTITY_Y: YTransform = { origin: 0, scale: 1 };

function transformY(view: WindowedSignalView, { origin, scale }: YTransform): WindowedSignalView {
	if (origin === 0 && scale === 1) return view;
	const y = new Float64Array(view.y.length);
	for (let i = 0; i < y.length; i++) y[i] = (view.y[i] - origin) * scale;
	return { ...view, y };
}

export function plotSeriesForViews(
	views: readonly WindowedSignalView[],
	yAxisFor: (view: WindowedSignalView) => YAxisId,
	transforms?: ReadonlyMap<YAxisId, YTransform>
): PlotSeriesConfig[] {
	return views.flatMap((view) => {
		if (view.x.length === 0) return [];
		const yAxis = yAxisFor(view);
		const data = transformY(view, transforms?.get(yAxis) ?? IDENTITY_Y);
		const line = lineSeries(data, yAxis);
		return view.sampled ? [line] : [line, sampleMarkerSeries(data, yAxis)];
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
