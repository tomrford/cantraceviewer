import {
	Menu,
	MenuContent,
	MenuItem,
	MenuSeparator,
	MenuSub,
	MenuSubContent,
	MenuSubTrigger
} from '@ui-sdk/react/menu';
import { BoxSelect, ChevronRight, Copy, Crosshair, Download, RotateCcw, X } from 'lucide-react';
import { type ComponentProps, useEffect, useRef, useState, useTransition } from 'react';

import { CrosshairItems } from '@/components/crosshair-items';
import { DropOverlay } from '@/components/drop-overlay';
import { PlotCrosshairOverlay } from '@/components/plot-crosshair-overlay';
import { PlotInteraction } from '@/components/plot-interaction';
import { ShortcutKey } from '@/components/shortcut-key';
import { SignalPlotAxes } from '@/components/signal-plot-axes';
import { SignalPlotLegend } from '@/components/signal-plot-legend';
import { zoomActions } from '@/components/zoom-actions';
import { shortcutLabel } from '@/lib/keyboard-shortcuts';
import { mountChart, type RendererState } from '@/lib/plot/plot-chart';
import type { CrosshairId } from '@/lib/plot/plot-crosshair';
import { exportPlotImage, type ImageDestination } from '@/lib/plot/plot-image-export';
import type { PlotPoint } from '@/lib/plot/plot-viewport';
import { cn } from '@/lib/utils';
import { clearSelectedSignals } from '@/store/plot-data';
import { deleteCrosshair, toggleBoxZoom, upsertCrosshair } from '@/store/plot-view';
import { useAppStore } from '@/store/store';

const EMPTY_MESSAGE = 'Select signals from the signal selector to view them.';

type ContextTarget = { point: PlotPoint | null; crosshairId: CrosshairId | null };

/**
 * The signal plot with its overlays. Frames are pushed from store subscriptions on one animation
 * frame, outside React rendering; React renders only discrete plot state.
 */
export function SignalPlot({
	dropActive = false,
	className,
	...props
}: ComponentProps<'section'> & { dropActive?: boolean }) {
	const rootRef = useRef<HTMLElement>(null);
	const surfaceRef = useRef<HTMLDivElement>(null);
	const [renderer, setRenderer] = useState<RendererState>({ status: 'loading' });
	const [contextTarget, setContextTarget] = useState<ContextTarget | null>(null);
	const [imageExportBusy, startImageExport] = useTransition();

	const hasPlottableSignals = useAppStore((s) => s.hasPlottableSignals);
	const hasSelectedSignals = useAppStore((s) => s.selected.size > 0);
	const dataReady = useAppStore((s) => s.plotModel.fullDomain !== null);
	const isFitAll = useAppStore((s) => s.isFitAll);
	const boxZoomEnabled = useAppStore((s) => s.boxZoomEnabled);
	const legendVisible = useAppStore((s) => s.legendVisible);
	// A remembered point is meaningless once nothing is plotted.
	const contextMenu = hasPlottableSignals ? contextTarget : null;
	const removableCrosshair = contextMenu?.crosshairId ?? null;
	const hasData = hasPlottableSignals && dataReady;
	const rendererMessage =
		renderer.status === 'loading'
			? hasData
				? 'Starting plot renderer…'
				: null
			: renderer.status === 'error'
				? renderer.message
				: null;

	useEffect(() => {
		const root = rootRef.current;
		const surface = surfaceRef.current;
		if (root === null || surface === null) return;
		return mountChart(root, surface, setRenderer);
	}, []);

	function rememberContextMenuPoint(
		point: PlotPoint | null,
		crosshairId: CrosshairId | null = null
	) {
		setContextTarget({ point, crosshairId });
	}

	function placeCrosshairAtContextPoint(id: CrosshairId) {
		if (contextMenu?.point) upsertCrosshair({ id, ...contextMenu.point });
	}

	function exportCurrentView(destination: ImageDestination) {
		const root = rootRef.current;
		if (root !== null) startImageExport(() => exportPlotImage(root, destination));
	}

	return (
		<section
			ref={rootRef}
			className={cn(
				// Isolated so the z-indexes below stay under modal backdrops, which have none of their own.
				'relative isolate min-h-0 flex-1 overflow-hidden bg-background',
				dropActive && 'outline-2 -outline-offset-2 outline-emerald-500/70',
				className
			)}
			{...props}
		>
			{dropActive && (
				<DropOverlay data-export-ignore className="z-60">
					Drop trace to open
				</DropOverlay>
			)}
			<div ref={surfaceRef} className="absolute inset-0" aria-label="Selected signal plot" />

			{hasPlottableSignals && (
				<Menu>
					<PlotInteraction plotSurface={surfaceRef} onContextMenuPoint={rememberContextMenuPoint}>
						<PlotCrosshairOverlay id={1} onContextMenuPoint={rememberContextMenuPoint} />
						<PlotCrosshairOverlay id={2} onContextMenuPoint={rememberContextMenuPoint} />
					</PlotInteraction>
					<MenuContent className="w-52">
						{zoomActions.map(({ action, Icon, run }) => (
							<MenuItem
								key={action}
								value={action}
								disabled={action === 'resetZoom' && isFitAll}
								onSelect={run}
							>
								<Icon />
								{shortcutLabel(action)}
								<ShortcutKey action={action} className="ml-auto" />
							</MenuItem>
						))}
						<MenuSeparator />
						<MenuSub>
							<MenuSubTrigger>
								<Crosshair />
								Crosshairs
								<ChevronRight className="ml-auto" />
							</MenuSubTrigger>
							<MenuSubContent className="w-44">
								<CrosshairItems
									atPointer
									place={placeCrosshairAtContextPoint}
									disabled={!contextMenu?.point}
								/>
							</MenuSubContent>
						</MenuSub>
						{removableCrosshair !== null && (
							<MenuItem onSelect={() => deleteCrosshair(removableCrosshair)}>
								<X />
								Remove C{removableCrosshair}
							</MenuItem>
						)}
						<MenuItem onSelect={toggleBoxZoom}>
							<BoxSelect />
							{boxZoomEnabled ? 'Use drag pan' : 'Use box zoom'}
							<ShortcutKey className="ml-auto" action="toggleBoxZoom" />
						</MenuItem>
						<MenuSeparator />
						<MenuItem disabled={imageExportBusy} onSelect={() => exportCurrentView('copy')}>
							<Copy />
							Copy image
						</MenuItem>
						<MenuItem disabled={imageExportBusy} onSelect={() => exportCurrentView('save')}>
							<Download />
							Save image
						</MenuItem>
						<MenuSeparator />
						<MenuItem
							disabled={!hasSelectedSignals}
							className="text-destructive"
							onSelect={clearSelectedSignals}
						>
							<RotateCcw />
							Clear selected signals
						</MenuItem>
					</MenuContent>
				</Menu>
			)}

			{hasData && renderer.status === 'ready' && <SignalPlotAxes />}

			{hasPlottableSignals && legendVisible && <SignalPlotLegend />}

			{(rendererMessage !== null || !hasData) && (
				<div
					role={
						rendererMessage === null ? undefined : renderer.status === 'error' ? 'alert' : 'status'
					}
					className="absolute inset-0 z-30 flex items-center justify-center px-6 text-center text-sm text-muted-foreground"
				>
					{rendererMessage ?? EMPTY_MESSAGE}
				</div>
			)}
		</section>
	);
}
