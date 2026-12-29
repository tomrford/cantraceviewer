import { MenuItem } from '@ui-sdk/react/menu';
import { Crosshair, X } from 'lucide-react';

import { ShortcutKey } from '@/components/shortcut-key';
import { crosshairById, type CrosshairId } from '@/lib/plot/plot-crosshair';
import { clearCrosshairs } from '@/store/plot-view';
import { useAppStore } from '@/store/store';

export function CrosshairItems({
	place,
	disabled,
	atPointer = false
}: {
	place: (id: CrosshairId) => void;
	disabled: boolean;
	atPointer?: boolean;
}) {
	const hasC1 = useAppStore((s) => crosshairById(s.crosshairs, 1) !== null);
	const hasC2 = useAppStore((s) => crosshairById(s.crosshairs, 2) !== null);
	return (
		<>
			{([1, 2] as const).map((id) => (
				<MenuItem key={id} value={'placeC' + id} disabled={disabled} onSelect={() => place(id)}>
					<Crosshair />
					{!atPointer && (id === 1 ? hasC1 : hasC2) ? 'Centre' : 'Place'} C{id}
					<ShortcutKey action={id === 1 ? 'placeC1' : 'placeC2'} className="ml-auto" />
				</MenuItem>
			))}
			<MenuItem
				value="clearCrosshairs"
				className="text-destructive"
				disabled={!hasC1 && !hasC2}
				onSelect={clearCrosshairs}
			>
				<X />
				Clear all
				<ShortcutKey action="clearCrosshairs" className="ml-auto" />
			</MenuItem>
		</>
	);
}
