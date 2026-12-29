import { Button } from '@ui-sdk/react/button';
import { Menu, MenuContent, MenuTrigger } from '@ui-sdk/react/menu';
import { Toggle } from '@ui-sdk/react/toggle';
import { Toolbar, ToolbarButton, ToolbarGroup } from '@ui-sdk/react/toolbar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip';
import { Crosshair, List, SquareDashed } from 'lucide-react';
import type { ReactElement } from 'react';

import { CrosshairItems } from '@/components/crosshair-items';
import { ShortcutKey } from '@/components/shortcut-key';
import { zoomActions } from '@/components/zoom-actions';
import { type ShortcutAction, shortcutLabel } from '@/lib/keyboard-shortcuts';
import { placeCrosshair, setBoxZoomEnabled, setLegendVisible } from '@/store/plot-view';
import { useAppStore } from '@/store/store';

export function PlotToolbar({ disabled }: { disabled: boolean }) {
	const isFitAll = useAppStore((s) => s.isFitAll);
	const boxZoom = useAppStore((s) => s.boxZoomEnabled);
	const legend = useAppStore((s) => s.legendVisible);
	const canPlace = useAppStore((s) => s.activeViewport !== null);
	const hasCrosshairs = useAppStore((s) => s.crosshairs.length > 0);
	const boxLabel = boxZoom ? 'Use drag pan' : 'Use box zoom';
	const legendLabel = legend ? 'Hide legend' : 'Show legend';
	return (
		<Toolbar className="flex items-center gap-2" aria-label="Plot controls">
			<ToolbarGroup className="control-group" aria-label="Plot zoom controls">
				{zoomActions.map(({ action, Icon, run }) => {
					const label = shortcutLabel(action);
					const inactive = disabled || (action === 'resetZoom' && isFitAll);
					return (
						<ToolbarTooltip key={action} label={label} action={action}>
							<ToolbarButton
								render={<Button focusableWhenDisabled disabled={inactive} />}
								aria-label={label}
								disabled={inactive}
								onClick={run}
							>
								<Icon />
							</ToolbarButton>
						</ToolbarTooltip>
					);
				})}
			</ToolbarGroup>
			<ToolbarGroup className="control-group" aria-label="Plot display controls">
				<ToolbarTooltip label={boxLabel} action="toggleBoxZoom">
					<Toggle
						aria-label={boxLabel}
						disabled={disabled}
						pressed={boxZoom}
						onPressedChange={setBoxZoomEnabled}
					>
						<SquareDashed />
					</Toggle>
				</ToolbarTooltip>
				<Menu>
					<ToolbarTooltip label="Crosshairs">
						<ToolbarButton
							render={<MenuTrigger disabled={disabled} focusableWhenDisabled />}
							className={hasCrosshairs ? 'bg-muted' : ''}
							disabled={disabled}
							aria-label="Manage crosshairs"
						>
							<Crosshair />
						</ToolbarButton>
					</ToolbarTooltip>
					<MenuContent align="end" className="w-52">
						<CrosshairItems place={(id) => placeCrosshair(id, 'center')} disabled={!canPlace} />
					</MenuContent>
				</Menu>
				<ToolbarTooltip label={legendLabel} action="toggleLegend">
					<Toggle
						aria-label={legendLabel}
						disabled={disabled}
						pressed={legend}
						onPressedChange={setLegendVisible}
					>
						<List />
					</Toggle>
				</ToolbarTooltip>
			</ToolbarGroup>
		</Toolbar>
	);
}

function ToolbarTooltip({
	label,
	action,
	children
}: {
	label: string;
	action?: ShortcutAction;
	children: ReactElement;
}) {
	return (
		<Tooltip delay={500}>
			<TooltipTrigger render={children} />
			<TooltipContent>
				{label}
				{action && <ShortcutKey action={action} />}
			</TooltipContent>
		</Tooltip>
	);
}
