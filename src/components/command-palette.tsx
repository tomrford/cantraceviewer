import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandGroupLabel,
	CommandInput,
	CommandItem,
	CommandList
} from '@ui-sdk/react/command';
import { Search } from 'lucide-react';
import { flushSync } from 'react-dom';

import { ShortcutKey } from '@/components/shortcut-key';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
	groupedShortcuts,
	type ShortcutAction,
	shortcutEnabled,
	shortcutLabel,
	type ShortcutState
} from '@/lib/keyboard-shortcuts';
import { setPaletteOpen } from '@/store/app-shell';
import { useAppStore } from '@/store/store';

const groups = groupedShortcuts().map(({ group, actions }) => ({
	group,
	actions: actions.filter((action) => action !== 'showPalette')
}));

export function CommandPalette({
	state,
	onRun
}: {
	state: ShortcutState;
	onRun: (action: ShortcutAction) => void;
}) {
	const open = useAppStore((s) => s.paletteOpen);

	function run(action: ShortcutAction): void {
		// Complete focus restoration before the next panel claims focus.
		flushSync(() => setPaletteOpen(false));
		onRun(action);
	}

	return (
		<Dialog open={open} onOpenChange={setPaletteOpen}>
			<DialogContent showClose={false} className="gap-0 overflow-hidden p-0" initialFocus="input">
				<DialogTitle className="sr-only">Command palette</DialogTitle>
				<Command autoHighlight filter="fuzzy">
					<div className="flex items-center gap-2 border-b px-3">
						<Search className="size-4 text-muted-foreground" />
						<CommandInput
							className="h-11 w-full text-sm outline-none"
							aria-label="Search commands"
							placeholder="Search for a command..."
						/>
					</div>
					<CommandList className="max-h-[min(55vh,22rem)] overflow-y-auto p-1">
						<CommandEmpty className="p-6 text-center text-muted-foreground empty:hidden">
							No matching command.
						</CommandEmpty>
						{groups.map(({ group, actions }) => (
							<CommandGroup key={group}>
								<CommandGroupLabel className="px-2 py-1.5 text-xs text-muted-foreground">
									{group}
								</CommandGroupLabel>
								{actions.map((action) => (
									<CommandItem
										key={action}
										value={action}
										label={shortcutLabel(action)}
										disabled={!shortcutEnabled(action, state)}
										onSelect={() => run(action)}
									>
										<span>{shortcutLabel(action)}</span>
										<ShortcutKey className="ml-auto" action={action} />
									</CommandItem>
								))}
							</CommandGroup>
						))}
					</CommandList>
				</Command>
			</DialogContent>
		</Dialog>
	);
}
