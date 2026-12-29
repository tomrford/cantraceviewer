import { Command, CommandInput, CommandList } from '@ui-sdk/react/command';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog';
import { Label } from '@ui-sdk/react/label';
import { Toggle, ToggleGroup } from '@ui-sdk/react/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip';
import { Check, ListFilter, Plus, Search, X } from 'lucide-react';
import { type ReactNode, type RefObject, useId, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { DropOverlay } from '@/components/drop-overlay';
import { ErrorDialog } from '@/components/error-dialog';
import { PanelHeader } from '@/components/panel-header';
import { SelectorTree, SignalResults } from '@/components/selector-tree';
import { Button, buttonVariants } from '@/components/ui/button';
import { useFileDrop } from '@/hooks/use-file-drop';
import { dbcFilesFromDrop } from '@/lib/file-drop';
import { panelShadow } from '@/lib/panel-shadow';
import { searchSignals, selectorRows } from '@/lib/selector-list';
import {
	advanceWalkthroughAfterDbcAdded,
	advanceWalkthroughAfterSignalToggle,
	deleteDbc,
	setSignalSelectorOpen
} from '@/store/app-shell';
import { addDbcFiles, clearDbcError } from '@/store/dbc-files';
import { toggleSignal } from '@/store/plot-data';
import { appStore, useAppStore } from '@/store/store';

function withKey(keys: ReadonlySet<string>, key: string, present: boolean): ReadonlySet<string> {
	const next = new Set(keys);
	if (present) next.add(key);
	else next.delete(key);
	return next;
}

/**
 * Signal selector sheet. A non-modal dialog that stays open on outside presses, so signals can be
 * ticked while the plot stays interactive behind it; `children` must render the `DialogTrigger`.
 * Filter, expansion and scroll state persist across open/close.
 */
export function SignalSelectorDialog({
	searchInputRef,
	children
}: {
	searchInputRef: RefObject<HTMLInputElement | null>;
	children: ReactNode;
}) {
	const open = useAppStore((s) => s.signalSelectorOpen);
	const searchId = useId();
	const dbcInput = useRef<HTMLInputElement>(null);
	const scrollTop = useRef(0);
	const [search, setSearch] = useState('');
	const [activeOnly, setActiveOnly] = useState(false);
	const [hideUnavailable, setHideUnavailable] = useState(false);
	const [expansion, setExpansion] = useState<ReadonlySet<string>>(() => new Set());
	const isLoading = useAppStore((s) => s.dbcLoading);
	const dbcError = useAppStore((s) => s.dbcError);
	const indexes = useAppStore((s) => (open ? s.selectorSearchIndexes : null));
	const selected = useAppStore(
		useShallow((s) => (open && activeOnly ? new Set(s.selected.keys()) : null))
	);
	const filtering = !!search.trim() || activeOnly;
	const [cursor, setCursor] = useState<{ value: string; index: number } | null>(null);
	const results = useMemo(
		() => (indexes && filtering ? searchSignals(indexes, search, hideUnavailable, selected) : []),
		[indexes, filtering, search, hideUnavailable, selected]
	);
	// Command remounts on reopen. Keep its Enter target and the virtual window in sync.
	const current = cursor && results[cursor.index];
	const highlight =
		cursor && current?.value === cursor.value && !current.disabled
			? cursor.index
			: results.findIndex((item) => !item.disabled);
	const rows = useMemo(
		() => (indexes && !filtering ? selectorRows(indexes, expansion, hideUnavailable) : []),
		[indexes, filtering, expansion, hideUnavailable]
	);

	async function addFiles(files: File[]) {
		if (files.length === 0) return;
		const previousCount = appStore.getState().dbcFiles.length;
		await addDbcFiles(files);
		if (appStore.getState().dbcFiles.length > previousCount) advanceWalkthroughAfterDbcAdded();
	}

	const { dropActive, dropHandlers } = useFileDrop((files) => {
		void addFiles(dbcFilesFromDrop(files));
	});

	function setExpanded(key: string, isOpen: boolean) {
		setExpansion((current) => withKey(current, key, isOpen));
	}

	async function removeDbc(dbcId: string) {
		const dbc = appStore.getState().selectorFiles.find((file) => file.id === dbcId);
		const removed = new Set([dbcId, ...(dbc?.messages ?? []).map((message) => message.key)]);
		const withoutRemoved = (current: ReadonlySet<string>) =>
			new Set([...current].filter((key) => !removed.has(key)));
		setExpansion(withoutRemoved);
		await deleteDbc(dbcId);
	}

	function handleToggleSignal(key: string) {
		void toggleSignal(key);
		advanceWalkthroughAfterSignalToggle();
	}

	const addDbcLabel = isLoading ? 'Loading DBC' : 'Add DBC';
	const filterValues = [
		...(activeOnly ? ['active'] : []),
		...(hideUnavailable ? ['available'] : [])
	];

	function changeFilters(values: string[]) {
		setActiveOnly(values.includes('active'));
		setHideUnavailable(values.includes('available'));
	}

	const activeOnlyLabel = activeOnly ? 'Show all DBC signals' : 'Show selected DBC signals only';
	const unavailableLabel = hideUnavailable
		? 'Show unavailable signals'
		: 'Hide unavailable signals';

	return (
		<>
			<Dialog
				open={open}
				onOpenChange={setSignalSelectorOpen}
				modal={false}
				closeOnOutsidePress={false}
			>
				{children}

				<DialogContent
					data-walkthrough-target="signal-selector-panel"
					aria-modal="false"
					// Overlays its trigger: the close button lands exactly where the trigger sits.
					className="fixed top-2 left-2 z-50 grid h-[calc(100vh-1rem)] w-[min(26rem,calc(100vw-1rem))] origin-top-left grid-rows-[auto_minmax(0,1fr)] gap-3 overflow-hidden rounded-lg border border-border/70 bg-popover/90 p-4 pt-14 text-xs text-popover-foreground outline-hidden backdrop-blur-md"
					style={panelShadow}
					{...dropHandlers}
				>
					{dropActive && (
						<DropOverlay className="rounded-lg bg-popover/25">Drop DBC files to add</DropOverlay>
					)}

					<input
						ref={dbcInput}
						className="hidden"
						type="file"
						accept=".dbc,text/plain"
						multiple
						onChange={(event) => {
							const files = Array.from(event.currentTarget.files ?? []);
							event.currentTarget.value = '';
							void addFiles(files);
						}}
					/>
					<Command
						className="contents"
						query={search}
						onQueryChange={(text, { reason }) => {
							if (reason === 'escape-key') setSignalSelectorOpen(false);
							else setSearch(text);
						}}
						items={results}
						filter={false}
						autoHighlight
						loop={false}
						value={results[highlight]?.value ?? null}
						onValueChange={(value, { index }) =>
							setCursor(value === null ? null : { value, index })
						}
						onAction={(key, { event }) => {
							if (event instanceof KeyboardEvent && event.repeat) return;
							handleToggleSignal(key);
							searchInputRef.current?.select();
						}}
					>
						{/* First focusable control so the SDK can defer the keyboard on touch. */}
						<div className="flex items-center gap-2">
							<div className="relative min-w-0 flex-1">
								<Label htmlFor={searchId} className="sr-only">
									Search
								</Label>
								<CommandInput
									ref={searchInputRef}
									id={searchId}
									aria-expanded={filtering}
									onFocus={(event) => event.currentTarget.select()}
									placeholder="Filter signals..."
									className="h-8 w-full rounded-md border border-input bg-transparent ps-8 pe-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
								/>
								<Search className="pointer-events-none absolute inset-s-2 top-1/2 size-4 -translate-y-1/2 opacity-50 select-none" />
							</div>
							<ToggleGroup
								multiple
								aria-label="Signal filters"
								value={filterValues}
								onValueChange={changeFilters}
							>
								<Tooltip delay={500}>
									<TooltipTrigger
										render={
											<Toggle value="active" className="size-8 px-0" aria-label={activeOnlyLabel} />
										}
									>
										<Check className="size-4" />
									</TooltipTrigger>
									<TooltipContent>{activeOnlyLabel}</TooltipContent>
								</Tooltip>
								<Tooltip delay={500}>
									<TooltipTrigger
										render={
											<Toggle
												value="available"
												className="size-8 px-0"
												aria-label={unavailableLabel}
											/>
										}
									>
										<ListFilter className="size-4" />
									</TooltipTrigger>
									<TooltipContent>{unavailableLabel}</TooltipContent>
								</Tooltip>
							</ToggleGroup>
						</div>

						<CommandList aria-label="Matching signals" className={filtering ? 'min-h-0' : 'hidden'}>
							{filtering && <SignalResults rows={results} highlight={highlight} />}
						</CommandList>
					</Command>
					<PanelHeader>
						<DialogClose
							className={buttonVariants({ variant: 'ghost', size: 'icon-lg' })}
							aria-label="Close signal selector"
						>
							<X className="size-4" />
						</DialogClose>
						<DialogTitle className="text-center">Signal Selector</DialogTitle>
						<Tooltip delay={500}>
							<TooltipTrigger
								render={
									<Button
										data-walkthrough-target="add-dbc"
										variant="ghost"
										size="icon-lg"
										className="justify-self-end"
										data-agent-hidden=""
										focusableWhenDisabled
										disabled={isLoading}
										aria-label={addDbcLabel}
										onClick={() => dbcInput.current?.click()}
									/>
								}
							>
								<Plus className="size-4" />
							</TooltipTrigger>
							<TooltipContent>{addDbcLabel}</TooltipContent>
						</Tooltip>
					</PanelHeader>
					{!filtering && (
						<SelectorTree
							rows={rows}
							scrollTop={scrollTop}
							onScrollTopChange={(top) => {
								if (open) scrollTop.current = top;
							}}
							onExpandedChange={setExpanded}
							onRemoveDbc={(id) => void removeDbc(id)}
							onToggleSignal={handleToggleSignal}
						/>
					)}
				</DialogContent>
			</Dialog>

			<ErrorDialog title="DBC failed to open" message={dbcError} onDismiss={clearDbcError} />
		</>
	);
}
