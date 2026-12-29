import {
	bindDrag,
	bindDragPreview,
	createAutoScroll,
	type DragPreview,
	dragThreshold
} from '@ui-sdk/core';
import {
	createMenuController,
	Menu,
	MenuContent,
	MenuContextTrigger,
	type MenuController,
	MenuItem
} from '@ui-sdk/react/menu';
import { GripVertical, Plus, Trash2 } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { SourceBadge } from '@/components/source-badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Choice } from '@/components/ui/select';
import {
	crosshairById,
	type LegendCrosshairMode,
	type PlotCrosshair
} from '@/lib/plot/plot-crosshair';
import { valueAtRatio } from '@/lib/plot/plot-viewport';
import {
	crosshairDeltaValue,
	crosshairValue,
	formatAxisTime,
	formatAxisValue,
	formatTimeDelta,
	type LegendSignalValue
} from '@/lib/plot/signal-plot-data';
import { PRIMARY_Y_AXIS_ID, type YAxisId } from '@/lib/plot/y-axis';
import type { DecodedPlotSignal } from '@/lib/signal';
import { cn } from '@/lib/utils';
import { axisFitRange, type PlotAxisView } from '@/store/derive';
import { addAxis, assignAxis, assignToNewAxis, canAddAxis, removeAxis } from '@/store/plot-axes';
import { setLegendCrosshairMode } from '@/store/plot-view';
import { type AppState, useAppStore } from '@/store/store';

/**
 * Plot legend: signals grouped by Y axis with crosshair readouts and axis management. Readouts
 * are selected per row and per axis header, so a crosshair drag re-renders only changed values.
 */
export function SignalPlotLegend() {
	const axes = useAppStore((s) => s.plotModel.axes);
	const addable = useAppStore(canAddAxis);
	const hasC1 = useAppStore((s) => crosshairById(s.crosshairs, 1) !== null);
	const hasC2 = useAppStore((s) => crosshairById(s.crosshairs, 2) !== null);
	const mode = useAppStore((s) => s.legendCrosshairMode);
	const [moveMenu] = useState(() => createMenuController<string>());

	const options: { value: LegendCrosshairMode; label: string }[] = [];
	if (hasC1) options.push({ value: 'c1', label: 'Value at C1' });
	if (hasC2) options.push({ value: 'c2', label: 'Value at C2' });
	if (hasC1 && hasC2) options.push({ value: 'delta', label: 'Delta C2 − C1' });
	const multiAxis = axes.length > 1;

	return (
		<div
			className={cn(
				'absolute top-3 right-3 z-50 max-h-[calc(100%-1.5rem)] overflow-auto rounded-lg border border-border/70 bg-popover/90 p-3 text-popover-foreground shadow-sm backdrop-blur',
				multiAxis ? 'w-[22rem]' : 'w-80'
			)}
		>
			{options.length > 0 && (
				<div className="mb-3 flex items-center justify-between gap-2">
					<span className="text-xs font-medium text-muted-foreground">Legend values</span>
					<Choice
						aria-label="Legend values"
						className="w-36"
						items={options}
						value={mode}
						onValueChange={setLegendCrosshairMode}
					/>
				</div>
			)}

			{/* Keep the menu mounted while a move reparents its trigger into another axis. */}
			<Menu controller={moveMenu}>
				<div className={multiAxis ? 'space-y-1' : 'space-y-2'}>
					{axes.map((axis) => (
						<LegendAxisGroup key={axis.id} axis={axis} showHeader={multiAxis} moveMenu={moveMenu} />
					))}
				</div>
				<MenuContent<string>
					align="start"
					className="w-48"
					aria-label="Move signal to another Y axis"
					// Moving axes remounts the row; let the menu restore focus to its new trigger.
					finalFocus={() => {
						const key = moveMenu.getPayload();
						return key ? document.getElementById(moveTriggerId(key)) : null;
					}}
				>
					{({ payload: moveSignalKey }) =>
						moveSignalKey && (
							<>
								<div className="px-2 py-1 text-xs font-medium text-muted-foreground">Move to</div>
								{axes.map((target) => (
									<MenuItem
										key={target.id}
										className="h-6 font-normal [&_svg]:size-3"
										disabled={target.signals.some((view) => view.signal.key === moveSignalKey)}
										onSelect={() => assignAxis(moveSignalKey, target.id)}
									>
										{target.label}
									</MenuItem>
								))}
								{addable && (
									<MenuItem
										className="h-6 font-normal [&_svg]:size-3"
										onSelect={() => assignToNewAxis(moveSignalKey)}
									>
										<Plus />
										New Y axis
									</MenuItem>
								)}
							</>
						)
					}
				</MenuContent>
			</Menu>

			{addable && (
				<Button variant="outline" className="mt-2 w-full" onClick={() => addAxis()}>
					<Plus data-icon="inline-start" />
					Add Y axis
				</Button>
			)}

			<LegendReadout multiAxis={multiAxis} />
		</div>
	);
}

/** The crosshair time/value line; the only legend part that follows crosshair positions. */
function LegendReadout({ multiAxis }: { multiAxis: boolean }) {
	const crosshairs = useAppStore((s) => s.crosshairs);
	const mode = useAppStore((s) => s.legendCrosshairMode);
	const timestampMode = useAppStore((s) => s.timestampMode);
	const measurementStartMs = useAppStore((s) => s.trace?.metadata.measurementStartMs);
	const cursorText = useAppStore((s) => (multiAxis ? null : axisCursorText(s, PRIMARY_Y_AXIS_ID)));
	const c1 = crosshairById(crosshairs, 1);
	const c2 = crosshairById(crosshairs, 2);

	if (mode === 'delta' && c1 !== null && c2 !== null) {
		return (
			<div className="mt-2 font-mono text-xs text-muted-foreground tabular-nums">
				C2 − C1 · Δt {formatTimeDelta(c2.x - c1.x)}
				{cursorText === null ? '' : ` · ${cursorText}`}
			</div>
		);
	}
	const active = mode === 'c1' ? c1 : mode === 'c2' ? c2 : null;
	if (active === null) return null;
	return (
		<div className="mt-2 font-mono text-xs text-muted-foreground tabular-nums">
			C{active.id} · {formatAxisTime(active.x, { measurementStartMs, mode: timestampMode })}
			{cursorText === null ? '' : ` · ${cursorText}`}
		</div>
	);
}

function LegendAxisGroup({
	axis,
	showHeader,
	moveMenu
}: {
	axis: PlotAxisView;
	showHeader: boolean;
	moveMenu: MenuController<string>;
}) {
	const cursorText = useAppStore((s) =>
		showHeader && axis.signals.length > 0 ? axisCursorText(s, axis.id) : null
	);

	return (
		<div
			className={cn(
				'rounded-md data-[drop-active]:border-dashed data-[drop-active]:border-ring data-[drop-active]:bg-accent/40',
				showHeader && 'border border-transparent p-1.5'
			)}
			data-legend-axis={axis.id}
			// A div keeps the block layout that a fieldset would change.
			// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
			role="group"
			aria-label={axis.label}
		>
			{showHeader && (
				<div className="mb-1.5 flex items-center gap-2 text-xs">
					<span className="rounded-sm bg-muted-foreground px-1 font-mono text-[0.625rem] leading-4 font-semibold text-background">
						Y{axis.index + 1}
					</span>
					<span className="min-w-0 flex-1 truncate text-muted-foreground">{axis.unit ?? ''}</span>
					{cursorText !== null && (
						<span className="font-mono text-muted-foreground tabular-nums">{cursorText}</span>
					)}
					{axis.index !== 0 && (
						<Button
							variant="ghost-destructive"
							size="icon-xs"
							className="-mr-1"
							aria-label={`Remove ${axis.label}`}
							onClick={() => removeAxis(axis.id)}
						>
							<Trash2 className="size-3" />
						</Button>
					)}
				</div>
			)}

			{axis.signals.length === 0 ? (
				<p className="px-1 py-2 text-xs text-muted-foreground italic">Drag or move signals here.</p>
			) : (
				<ul className="space-y-2">
					{axis.signals.map((view) => (
						<LegendSignalRow key={view.signal.key} view={view} moveMenu={moveMenu} />
					))}
				</ul>
			)}
		</div>
	);
}

function LegendSignalRow({
	view,
	moveMenu
}: {
	view: DecodedPlotSignal;
	moveMenu: MenuController<string>;
}) {
	const { signal } = view;
	// Only `value` follows a crosshair drag; `movable` is a boolean, so axis edits elsewhere don't re-render the row.
	const movable = useAppStore((s) => s.plotModel.axes.length > 1);
	const value = useAppStore(
		useShallow((s) => legendValue(view, s.crosshairs, s.legendCrosshairMode))
	);

	const stopDrag = useRef<(() => void) | null>(null);
	useEffect(() => () => stopDrag.current?.(), [movable]);

	return (
		<li
			className={cn(
				'grid min-w-0 items-center gap-2 rounded-sm text-xs',
				movable
					? value !== null
						? 'grid-cols-[1.25rem_0.75rem_minmax(0,1fr)_auto]'
						: 'grid-cols-[1.25rem_0.75rem_minmax(0,1fr)]'
					: value !== null
						? 'grid-cols-[0.75rem_minmax(0,1fr)_auto]'
						: 'grid-cols-[0.75rem_minmax(0,1fr)]'
			)}
		>
			{movable && (
				<MenuContextTrigger
					render={<button type="button" aria-label={`Move ${signal.label} to another Y axis`} />}
					id={moveTriggerId(signal.key)}
					onPointerDown={({ currentTarget, nativeEvent }) => {
						if (!nativeEvent.isPrimary || nativeEvent.button !== 0 || nativeEvent.ctrlKey) return;
						stopDrag.current?.();
						bindSignalDrag(currentTarget, nativeEvent, signal.key, stopDrag);
					}}
					payload={signal.key}
					onKeyDown={(event) => {
						if (
							event.key !== 'Enter' &&
							event.key !== ' ' &&
							event.key !== 'ContextMenu' &&
							!(event.shiftKey && event.key === 'F10')
						)
							return;
						event.preventDefault();
						void moveMenu.open({ anchor: event.currentTarget, payload: signal.key });
					}}
					aria-haspopup="menu"
					title="Drag to another Y axis; right-click or press Enter for move options"
					className={cn(
						buttonVariants({ variant: 'ghost', size: 'icon-xs' }),
						'cursor-grab touch-none appearance-none p-0 text-popover-foreground/80 hover:text-foreground active:cursor-grabbing'
					)}
				>
					<GripVertical size={16} strokeWidth={2.5} />
				</MenuContextTrigger>
			)}

			<span className="size-2 rounded-full" style={{ backgroundColor: view.color }} />
			<span
				className="flex min-w-0 items-center gap-1"
				title={signal.label}
				aria-label={signal.label}
			>
				<span className="min-w-0 flex-[0_1_max-content] truncate">{signal.signalName}</span>
				<span className="text-muted-foreground">&nbsp;(</span>
				<span className="min-w-0 flex-[0_9999_auto] truncate text-muted-foreground">
					{signal.messageName}
				</span>
				<span className="text-muted-foreground">)</span>
				{signal.sourceBadges?.map((badge) => (
					<SourceBadge key={badge}>{badge}</SourceBadge>
				))}
			</span>
			{value !== null && (
				<span
					className={cn('font-mono tabular-nums', value.outOfRange && 'text-destructive')}
					title={
						value.outOfRange
							? `Outside DBC range [${signal.format.minimum}, ${signal.format.maximum}]`
							: undefined
					}
				>
					{value.text}
				</span>
			)}
		</li>
	);
}

// Keep the preview in the page so Safari paints the same text and swatch as the legend.
function bindSignalDrag(
	grip: HTMLElement,
	down: PointerEvent,
	key: string,
	cleanup: RefObject<(() => void) | null>
) {
	const row = grip.closest('li');
	if (!row) return;
	let preview: DragPreview | undefined;
	let target: HTMLElement | null = null;
	let x = down.clientX;
	let y = down.clientY;
	function updateTarget() {
		const next =
			document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-legend-axis]') ?? null;
		if (next === target) return;
		target?.removeAttribute('data-drop-active');
		target = next;
		target?.setAttribute('data-drop-active', '');
	}
	const scroll = createAutoScroll({ onScroll: updateTarget });
	function clear() {
		cleanup.current = null;
		scroll.stop();
		target?.removeAttribute('data-drop-active');
		preview?.remove();
	}
	const stop = bindDrag(grip, down, {
		threshold: dragThreshold,
		cancelOnEscape: true,
		onStart() {
			preview = bindDragPreview(row, { x, y });
			preview.el.style.backgroundColor = 'var(--popover)';
			preview.el.classList.add('shadow-md', 'ring-1', 'ring-border');
		},
		onMove(point) {
			x = point.x;
			y = point.y;
			preview?.move(x, y);
			scroll.update(x, y);
			updateTarget();
		},
		onEnd(_, canceled) {
			const axis = target?.dataset.legendAxis;
			clear();
			if (!canceled && axis) assignAxis(key, axis);
		}
	});
	cleanup.current = () => {
		stop();
		clear();
	};
}

function legendValue(
	view: DecodedPlotSignal,
	crosshairs: PlotCrosshair[],
	mode: LegendCrosshairMode
): LegendSignalValue | null {
	const c1 = crosshairById(crosshairs, 1);
	const c2 = crosshairById(crosshairs, 2);
	if (mode === 'delta' && c1 !== null && c2 !== null) return crosshairDeltaValue(view, c1.x, c2.x);
	const crosshair = mode === 'c2' ? c2 : c1;
	return crosshair === null ? null : crosshairValue(view, crosshair.x);
}

function axisCursorText(state: AppState, axisId: YAxisId) {
	const range = axisFitRange(state.plotModel, axisId);
	if (range === null) return null;
	const c1 = crosshairById(state.crosshairs, 1);
	const c2 = crosshairById(state.crosshairs, 2);

	if (state.legendCrosshairMode === 'delta') {
		if (c1 === null || c2 === null) return null;
		return `Δy ${yText((c1.fitY - c2.fitY) * (range.max - range.min))}`;
	}

	const active = state.legendCrosshairMode === 'c1' ? c1 : c2;
	if (active === null) return null;
	return `y ${yText(valueAtRatio(range, active.fitY))}`;
}

function yText(value: number): string {
	return formatAxisValue(value) ?? '-';
}

function moveTriggerId(signalKey: string): string {
	return `move-signal-${signalKey}`;
}
