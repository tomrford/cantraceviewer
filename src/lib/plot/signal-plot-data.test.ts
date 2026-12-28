import { describe, expect, it } from 'vitest';

import { axisTicks } from '@/lib/plot/plot-axis-layout';
import { plotSeriesForViews } from '@/lib/plot/plot-series';
import {
	axisSplitDomain,
	crosshairDeltaValue,
	crosshairValue,
	formatAxisValue,
	formatDecodedValue,
	formatTimeDelta,
	renderIndexRange,
	signalSampleAt,
	signalYRange
} from '@/lib/plot/signal-plot-data';
import type { SignalFormat } from '@/lib/signal';

function view(x: number[], y: number[] = x, format: Partial<SignalFormat> = {}) {
	const series = { timesMs: new Float64Array(x), values: new Float64Array(y) };
	return {
		color: '#fff',
		series,
		x: series.timesMs,
		y: series.values,
		signal: {
			kind: 'mf4' as const,
			signalId: 0,
			key: 'signal',
			label: 'Signal',
			messageName: 'Message',
			signalName: 'Signal',
			format: {
				unit: '',
				valueType: 'integer' as const,
				factor: 1,
				offset: 0,
				minimum: 0,
				maximum: 0,
				valueDescriptions: [],
				...format
			}
		}
	};
}

const formatContext = {
	unit: 'km/h',
	valueType: 'integer' as const,
	factor: 0.1,
	offset: 0,
	minimum: 0,
	maximum: 250,
	valueDescriptions: [] as { rawValue: number; label: string }[]
};

describe('signal plot data', () => {
	it('includes neighboring indexes at window edges for line continuity', () => {
		expect(renderIndexRange(new Float64Array([0, 10, 20, 30, 40]), 10, 30)).toEqual({
			start: 0,
			end: 5
		});
	});

	it('brackets a line segment crossing an empty window', () => {
		expect(renderIndexRange(new Float64Array([0, 10, 20]), 12, 18)).toEqual({
			start: 1,
			end: 3
		});
	});

	it('returns an empty range for windows beyond the data', () => {
		expect(renderIndexRange(new Float64Array([0, 10, 20]), 30, 40)).toEqual({
			start: 3,
			end: 3
		});
	});

	it('excludes empty views and marks samples only on full-resolution views', () => {
		const series = plotSeriesForViews(
			[
				{ ...view([]), sampled: false },
				{ ...view([0, 1]), sampled: false },
				{ ...view([0, 1]), sampled: true }
			],
			() => 'y'
		);

		expect(series.map((entry) => entry.type)).toEqual(['line', 'scatter', 'line']);
	});

	it('routes each signal series to its assigned y axis', () => {
		const first = { ...view([0, 1]), sampled: false };
		const second = { ...view([0, 1]), sampled: false };
		const series = plotSeriesForViews([first, second], (candidate) =>
			candidate === second ? 'y1' : 'y'
		);

		expect(series.map((entry) => entry.yAxis)).toEqual(['y', 'y', 'y1', 'y1']);
	});

	it('fits the domain across views from min/max scans', () => {
		const views = [view([0, 50, 100], [10, 15, 20]), view([25, 75], [-10, 0])];
		expect(axisSplitDomain(views, views)).toMatchObject({ xMin: 0, xMax: 100 });
		expect(signalYRange(views)).toEqual({ min: -11.5, max: 21.5 });
	});

	it('fits x domain from min/max scan when timestamps are non-monotonic', () => {
		const views = [view([5, 1, 9, 3], [10, 20, 30, 40])];
		expect(axisSplitDomain(views, views)).toMatchObject({ xMin: 1, xMax: 9 });
	});

	it('skips samples with non-finite coordinates', () => {
		const views = [view([Number.NaN, 10, 20, 30], [5, 10, Number.POSITIVE_INFINITY, 20])];
		expect(axisSplitDomain(views, views)).toMatchObject({ xMin: 10, xMax: 30 });
		expect(signalYRange(views)).toEqual({ min: 9.5, max: 20.5 });
	});

	it('returns null when no view has finite points', () => {
		for (const views of [[], [view([])], [view([0, 1], [Number.NaN, Number.NaN])]]) {
			expect(axisSplitDomain(views, views)).toBeNull();
			expect(signalYRange(views)).toBeNull();
		}
	});

	it('recomputes the domain when the value series changes for the same time series', () => {
		const timesMs = new Float64Array([0, 100]);
		const base = view([], []);
		const first = { ...base, series: { timesMs, values: new Float64Array([0, 10]) } };
		const second = { ...base, series: { timesMs, values: new Float64Array([0, 40]) } };

		expect(signalYRange([first])).toEqual({ min: -0.5, max: 10.5 });
		expect(signalYRange([second])).toEqual({ min: -2, max: 42 });
	});

	it('carries rounded seconds into minutes', () => {
		expect(formatTimeDelta(119999.9)).toBe('2m 0.000s');
	});

	it('distinguishes neighbouring ticks when zoomed in', () => {
		const ticks = axisTicks({ min: 2000.1, max: 2000.4 });
		const step = ticks[0].value - ticks[1].value;
		expect(ticks.map(({ value }) => formatAxisValue(value, step))).toEqual([
			'2000.4',
			'2000.3',
			'2000.2',
			'2000.1'
		]);
	});

	it('flags values outside specified DBC limits, treating [0|0] as unspecified', () => {
		const limited = { ...formatContext, factor: 1 };
		expect(formatDecodedValue(251, limited).outOfRange).toBe(true);
		expect(formatDecodedValue(250, limited).outOfRange).toBe(false);
		expect(formatDecodedValue(999, { ...limited, maximum: 0 }).outOfRange).toBe(false);
	});

	it('preserves fractional floating-point values, deltas and range checks', () => {
		const floating = view([0, 10], [12.34, 12.49], {
			valueType: 'float64',
			unit: 'V',
			maximum: 12.4
		});
		expect(crosshairValue(floating, 0)).toEqual({
			text: '12.34 V',
			outOfRange: false
		});
		expect(crosshairValue(floating, 10)).toEqual({
			text: '12.49 V',
			outOfRange: true
		});
		expect(crosshairDeltaValue(floating, 0, 10)).toEqual({
			text: '0.15 V',
			outOfRange: false
		});
		expect(
			formatDecodedValue(12.34, { ...floating.signal.format, valueType: 'float32' }).text
		).toBe('12.34 V');
		expect(formatDecodedValue(0.00001234567, floating.signal.format).text).toBe('0.00001234567 V');

		const floatBoundary = {
			...floating.signal.format,
			valueType: 'float32' as const,
			minimum: -0.1,
			maximum: 0.1
		};
		expect(formatDecodedValue(Math.fround(0.1), floatBoundary)).toEqual({
			text: '0.1 V',
			outOfRange: false
		});
		expect(formatDecodedValue(Math.fround(-0.1), floatBoundary)).toEqual({
			text: '-0.1 V',
			outOfRange: false
		});
		expect(formatDecodedValue(Math.fround(0.100001), floatBoundary).outOfRange).toBe(true);
		expect(formatDecodedValue(Math.fround(-0.100001), floatBoundary).outOfRange).toBe(true);

		const preciseBounds = {
			...floating.signal.format,
			minimum: 0.12345674,
			maximum: 0.12345676
		};
		expect(formatDecodedValue(0.12345674, preciseBounds).outOfRange).toBe(false);
		expect(formatDecodedValue(0.12345676, preciseBounds).outOfRange).toBe(false);
		expect(formatDecodedValue(0.12345665, preciseBounds)).toEqual({
			text: '0.1234567 V',
			outOfRange: false
		});
		expect(formatDecodedValue(0.1234566, preciseBounds).outOfRange).toBe(true);
		expect(formatDecodedValue(0.1234569, preciseBounds).outOfRange).toBe(true);
	});

	it('treats absent bounds as unspecified for positive and negative native values', () => {
		const context = {
			...formatContext,
			valueType: 'float64' as const,
			minimum: 0,
			maximum: 0
		};
		expect(formatDecodedValue(-12.34, context)).toEqual({ text: '-12.34 km/h', outOfRange: false });
		expect(formatDecodedValue(12.34, context)).toEqual({ text: '12.34 km/h', outOfRange: false });
	});

	it('pads legend decimals to the chosen resolution', () => {
		const unlimited = { ...formatContext, unit: '', maximum: 0 };
		expect(formatDecodedValue(12, { ...unlimited, factor: 0.01 }).text).toBe('12.00');
		expect(formatDecodedValue(300, { ...unlimited, factor: 0.1 }).text).toBe('300.0');
	});

	it('preserves fractional offsets in legend values', () => {
		expect(
			formatDecodedValue(12.5, {
				...formatContext,
				valueType: 'integer' as const,
				factor: 1,
				offset: 0.5
			})
		).toEqual({
			text: '12.5 km/h',
			outOfRange: false
		});
	});

	it('preserves nonzero tiny legend values', () => {
		const tiny = { ...formatContext, unit: '', maximum: 0, factor: 1e-13 };
		expect(formatDecodedValue(1e-13, tiny).text).toBe('1.000000e-13');
		expect(formatDecodedValue(0, tiny).text).toBe('0');
		expect(formatDecodedValue(-0, tiny).text).toBe('0');
	});

	it('does not flag float noise at DBC range boundaries', () => {
		expect(formatDecodedValue(3 * 0.1, { ...formatContext, maximum: 0.3 })).toEqual({
			text: '0.3 km/h',
			outOfRange: false
		});
	});

	it('formats decoded legend values with units and out-of-range state', () => {
		expect(formatDecodedValue(42.37, formatContext)).toEqual({
			text: '42.4 km/h',
			outOfRange: false
		});
		expect(formatDecodedValue(300, formatContext)).toEqual({
			text: '300.0 km/h',
			outOfRange: true
		});
		expect(formatDecodedValue(42.37, { ...formatContext, minimum: 0, maximum: 0 })).toEqual({
			text: '42.4 km/h',
			outOfRange: false
		});
	});

	it('holds the prior sample between messages and shows a dash before the first sample', () => {
		const signal = view([10, 20, 30], [5, 10, 25], { unit: 'V', factor: 0.1 });

		expect(crosshairValue(signal, 9)).toEqual({
			text: '-',
			outOfRange: false
		});
		expect(crosshairValue(signal, 19)).toEqual({
			text: '5.0 V',
			outOfRange: false
		});
		expect(crosshairValue(signal, 20)).toEqual({
			text: '10.0 V',
			outOfRange: false
		});
		expect(crosshairDeltaValue(signal, 9, 25)).toEqual({
			text: '-',
			outOfRange: false
		});
		expect(crosshairDeltaValue(signal, 19, 29)).toEqual({
			text: '5.0 V',
			outOfRange: false
		});
		expect(crosshairDeltaValue(signal, 20, 30)).toEqual({
			text: '15.0 V',
			outOfRange: false
		});
	});

	it('returns the latest sample at or before the query time, or null before the first sample', () => {
		const times = new Float64Array([10, 20, 20, 30]);
		const values = new Float64Array([5, 10, 12, 25]);

		expect(signalSampleAt(times, values, 9)).toBeNull();
		expect(signalSampleAt(times, values, 10)).toEqual({ timeMs: 10, value: 5 });
		expect(signalSampleAt(times, values, 15)).toEqual({ timeMs: 10, value: 5 });
		expect(signalSampleAt(times, values, 19.999)).toEqual({ timeMs: 10, value: 5 });
		expect(signalSampleAt(times, values, 20)).toEqual({ timeMs: 20, value: 12 });
		expect(signalSampleAt(times, values, 29)).toEqual({ timeMs: 20, value: 12 });
		expect(signalSampleAt(times, values, 35)).toEqual({ timeMs: 30, value: 25 });
		expect(signalSampleAt(times, values, Number.NaN)).toBeNull();
		expect(signalSampleAt(new Float64Array(), new Float64Array(), 10)).toBeNull();
	});

	it('does not calculate numeric deltas for enumerated signals', () => {
		const signal = view([0, 10], [0, 1], {
			valueDescriptions: [
				{ rawValue: 0, label: 'Off' },
				{ rawValue: 1, label: 'On' }
			]
		});

		expect(crosshairDeltaValue(signal, 0, 10)).toEqual({
			text: 'N/A',
			outOfRange: false
		});
	});

	it('formats signed crosshair time deltas as durations', () => {
		expect(formatTimeDelta(1234)).toBe('1.234s');
		expect(formatTimeDelta(-61_250)).toBe('-1m 1.250s');
	});
});
