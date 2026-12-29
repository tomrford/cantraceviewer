import type { AgentAction } from '@ui-sdk/react/agent';

import { displayDbcName } from '@/lib/dbc-file-types';
import { shortcutLabel } from '@/lib/keyboard-shortcuts';
import { crosshairAt, crosshairById, type LegendCrosshairMode } from '@/lib/plot/plot-crosshair';
import { valueAtRatio } from '@/lib/plot/plot-viewport';
import { EMPTY_AXIS_RANGE } from '@/lib/plot/signal-plot-data';
import { PRIMARY_Y_AXIS_ID } from '@/lib/plot/y-axis';
import { countSignals } from '@/lib/utils';
import {
	createWebMcpTools,
	type WebMcpCrosshairInput,
	type WebMcpTimeRange,
	type WebMcpTool
} from '@/lib/webmcp-tools';
import { axisFitRange } from '@/store/derive';
import { addAxis, assignAxis } from '@/store/plot-axes';
import { isSignalSelected, signalDecodeStatus, toggleSignal } from '@/store/plot-data';
import { setCrosshairs, setViewport } from '@/store/plot-view';
import { type AppState, appStore } from '@/store/store';

/** WebMCP cursor values are in primary-axis units; before anything is plotted that axis is 0-1. */
function primaryFitRange(state: AppState) {
	return axisFitRange(state.plotModel, PRIMARY_Y_AXIS_ID) ?? EMPTY_AXIS_RANGE;
}

type ModelContext = {
	registerTool: (tool: WebMcpTool, options?: { signal?: AbortSignal }) => Promise<void>;
};

declare global {
	interface Document {
		readonly modelContext?: ModelContext;
	}
}

const plotButtons = new Set([
	shortcutLabel('zoomIn'),
	shortcutLabel('zoomOut'),
	shortcutLabel('resetZoom'),
	'Add Y axis'
]);

// A generic press on a dialog or popover could reach file pickers, saved-file deletion or reset.
export function allowUiAction({ component, action, label, args }: AgentAction): boolean {
	if (!label) return false;
	switch (component) {
		case 'button':
			return action === 'press' && plotButtons.has(label);
		case 'menu':
			return label === 'Manage crosshairs' && (action === 'setOpen' || action === 'press');
		case 'dialog':
			return (
				action === 'setOpen' && (label === 'Open signal selector' || label === 'Signal Selector')
			);
		case 'popover':
			return action === 'setOpen' && (label === 'Open settings' || label === 'Settings');
		case 'command':
			return (
				label === 'Search' &&
				action === 'setQuery' &&
				args.length === 1 &&
				typeof args[0] === 'string'
			);
		case 'toggle':
			return (
				action === 'setPressed' ||
				((label === 'Theme' || label === 'Signal filters') && action === 'setValue')
			);
		case 'select':
			return action === 'setValue';
		default:
			return false;
	}
}

export function mountWebMcp(): () => void {
	const context = document.modelContext;
	if (typeof context?.registerTool !== 'function') return () => {};
	const controller = new AbortController();
	const { signal } = controller;
	void registerTraceTools(context, createWebMcpTools(storeHost), signal);
	// Only initialise the agent when the browser supports WebMCP.
	void import('@ui-sdk/react/agent')
		.then(({ createAgent, registerTools }) => {
			if (signal.aborted) return;
			const stop = registerTools(createAgent(), { allow: allowUiAction });
			signal.addEventListener('abort', stop, { once: true });
		})
		.catch((error) => console.warn('WebMCP UI tools unavailable', error));
	return () => controller.abort();
}

async function registerTraceTools(
	context: ModelContext,
	tools: WebMcpTool[],
	signal: AbortSignal
): Promise<void> {
	for (const tool of tools) {
		if (signal.aborted) return;
		try {
			await context.registerTool(tool, { signal });
		} catch (error) {
			if (signal.aborted) return;
			console.warn(`WebMCP: failed to register ${tool.name}`, error);
		}
	}
}

/** WebMCP host backed directly by the app stores, so tools see the same plot as the page. */
export const storeHost = {
	view: () => {
		const state = appStore.getState();
		const domain = state.plotModel.fullDomain;
		const { activeViewport: active, axisRanges, crosshairs, legendCrosshairMode } = state;
		const primaryFit = primaryFitRange(state);
		return {
			timeDomainMs: domain === null ? null : { startMs: domain.xMin, endMs: domain.xMax },
			timeWindowMs: active === null ? null : { startMs: active.xMin, endMs: active.xMax },
			isFullTimeRange:
				domain !== null && active?.xMin === domain.xMin && active.xMax === domain.xMax,
			axes: appStore.getState().axisIds.map((id, index) => ({
				axis: index + 1,
				range: axisRanges.get(id) ?? null
			})),
			crosshairs: crosshairs.map(({ id, x, fitY }) => ({
				id,
				timeMs: x,
				value: valueAtRatio(primaryFit, fitY)
			})),
			readout: legendCrosshairMode
		};
	},
	setTimeWindow: (range: WebMcpTimeRange) => {
		const active = appStore.getState().activeViewport;
		if (active === null) return null;
		setViewport({ ...active, xMin: range.startMs, xMax: range.endMs });
		const applied = appStore.getState().activeViewport;
		return applied === null ? null : { startMs: applied.xMin, endMs: applied.xMax };
	},
	setCrosshairs: (markers: WebMcpCrosshairInput[], readout?: LegendCrosshairMode) => {
		const state = appStore.getState();
		const primaryFit = primaryFitRange(state);
		// Without a value, a marker keeps its height or starts at the middle of the view.
		const centreFitY = (state.yWindow.top + state.yWindow.bottom) / 2;
		setCrosshairs(
			markers
				.map(({ id, timeMs, value }) =>
					value === undefined
						? { id, x: timeMs, fitY: crosshairById(state.crosshairs, id)?.fitY ?? centreFitY }
						: crosshairAt({ id, x: timeMs, y: value }, primaryFit)
				)
				.sort((a, b) => a.id - b.id),
			readout
		);
	},
	setSignalAxes: (assignments: Array<{ key: string; axis: number }>) => {
		for (const { key, axis } of assignments) {
			// addAxis refuses past the axis limit; stop rather than wait for an axis that cannot exist.
			while (appStore.getState().axisIds.length < axis) {
				if (addAxis() === null) break;
			}
			assignAxis(key, appStore.getState().axisIds[axis - 1]);
		}
	},
	signalCatalog: () => appStore.getState().selectorSearchIndexes,
	plottedSignals: () => appStore.getState().signals,
	isSignalSelected,
	toggleSignal,
	session: () => {
		const {
			plotRenderer,
			trace,
			traceName: displayName,
			traceWarning: warning,
			openingTrace: isLoading,
			dbcFiles: files,
			hasLoadedLibrary,
			dbcLoading,
			axisIds: ids,
			axisAssignment: assignment
		} = appStore.getState();
		const nativeCount = countSignals(trace?.mf4Catalog?.groups ?? []);
		return {
			renderer: plotRenderer,
			trace:
				trace === null
					? null
					: {
							name: displayName,
							fileName: trace.file.name,
							hasRawFrames: trace.hasRawFrames,
							validMessageCount: trace.metadata.validMessageCount,
							skippedLineCount: trace.metadata.skippedLineCount,
							durationNs: trace.metadata.durationNs,
							durationMs:
								trace.metadata.durationNs === null ? null : trace.metadata.durationNs / 1_000_000,
							measurementStartMs: trace.metadata.measurementStartMs,
							mf4NativeSignalCount: nativeCount,
							warning
						},
			traceLoading: isLoading,
			dbcLibrary: { loaded: hasLoadedLibrary, loading: dbcLoading },
			dbcs: files.map((file) => ({
				name: displayDbcName(file.name),
				origin: file.origin,
				messageCount: file.catalog.messages.length,
				signalCount: countSignals(file.catalog.messages)
			})),
			plotted: appStore.getState().signals.map(({ signal, series }) => {
				const decode = signalDecodeStatus(signal.key);
				return {
					key: signal.key,
					label: signal.label,
					unit: signal.format.unit,
					axis: ids.indexOf(assignment.get(signal.key) ?? PRIMARY_Y_AXIS_ID) + 1,
					decodeStatus: decode.isDecoding
						? ('decoding' as const)
						: decode.decodeError !== null
							? ('error' as const)
							: series !== null
								? ('ready' as const)
								: ('idle' as const),
					decodeError: decode.decodeError
				};
			})
		};
	}
};
