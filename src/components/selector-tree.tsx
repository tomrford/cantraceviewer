import { createVirtualizer } from '@ui-sdk/core';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Label } from '@ui-sdk/react/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip';
import {
	Check,
	ChevronDown,
	ChevronRight,
	CircleAlert,
	CornerDownLeft,
	LoaderCircle,
	Trash2
} from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { DbcInformation } from '@/components/dbc-information';
import { SourceBadge } from '@/components/source-badge';
import { Button } from '@/components/ui/button';
import type { SelectorDbcFile, SelectorDbcMessage, SelectorListRow } from '@/lib/selector-list';
import type { Signal } from '@/lib/signal';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/store/store';

const ROW_GAP_PX = 4;
const ROW_OVERSCAN = 8;

const rowButtonClass =
	'flex min-w-0 items-center gap-2 rounded-md text-left text-xs text-popover-foreground transition-[background-color,color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden';

type RowHandlers = {
	onExpandedChange: (key: string, open: boolean) => void;
	onRemoveDbc: (dbcId: string) => void;
	onToggleSignal: (key: string) => void;
};

type ListProps = RowHandlers & {
	getInitialScrollTop: () => number;
	onScrollTopChange: (top: number) => void;
};

/** Re-renders on scroll; only the rows in the virtual window are rendered. */
export function SelectorTree({
	rows,
	highlight,
	getInitialScrollTop,
	onScrollTopChange,
	...handlers
}: ListProps & {
	rows: SelectorListRow[];
	highlight: number;
}) {
	const scroller = useRef<HTMLDivElement>(null);
	const virtualizer = useMemo(
		() =>
			createVirtualizer({
				count: () => rows.length,
				estimate: (i) => (rows[i].kind === 'dbc' ? 32 : 28) + ROW_GAP_PX,
				key: (i) => rows[i].key,
				overscan: ROW_OVERSCAN
			}),
		[rows]
	);
	const items = useSyncExternalStore(virtualizer.subscribe, virtualizer.items);
	useLayoutEffect(() => {
		const element = scroller.current!;
		element.scrollTop = getInitialScrollTop();
	}, [getInitialScrollTop]);
	useLayoutEffect(() => virtualizer.connect(scroller.current!), [virtualizer]);
	useLayoutEffect(() => {
		if (highlight < 0) return;
		// Keep a row of context on either side, so the adjacent result is visible.
		virtualizer.scrollToIndex(Math.max(0, highlight - 1));
		virtualizer.scrollToIndex(Math.min(rows.length - 1, highlight + 1));
	}, [virtualizer, rows.length, highlight]);
	const totalSize = Math.max(0, virtualizer.size() - ROW_GAP_PX);

	return (
		<div className="relative min-h-0">
			<div
				ref={scroller}
				className="h-full [scrollbar-gutter:stable] overflow-y-auto pb-4"
				onScroll={(event) => onScrollTopChange(event.currentTarget.scrollTop)}
			>
				<div className="relative w-full" style={{ height: totalSize }}>
					<ul className="absolute top-0 right-0 left-0 w-full min-w-0">
						{items.map((item) => {
							const row = rows[item.index];
							if (!row) return null;
							return (
								<li
									key={item.key}
									className={cn(
										'absolute top-0 left-0 w-full',
										row.kind === 'dbc' &&
											'group/row flex h-8 items-center gap-1 rounded-md transition-[background-color] hover:bg-accent',
										row.kind === 'message' && 'h-7 pl-6',
										row.kind === 'signal' && 'h-7 pl-12'
									)}
									style={{ transform: `translateY(${item.start}px)` }}
								>
									{row.kind === 'dbc' ? (
										<DbcRow dbc={row.dbc} expanded={row.expanded} {...handlers} />
									) : row.kind === 'message' ? (
										<MessageRow message={row.message} expanded={row.expanded} {...handlers} />
									) : (
										<SignalRow
											highlighted={item.index === highlight}
											signal={row.signal}
											{...handlers}
										/>
									)}
								</li>
							);
						})}
					</ul>
				</div>
			</div>
		</div>
	);
}

function DbcRow({
	dbc,
	expanded,
	onExpandedChange,
	onRemoveDbc
}: RowHandlers & { dbc: SelectorDbcFile; expanded: boolean }) {
	const file = useAppStore((s) => s.dbcFiles.find((entry) => entry.id === dbc.id));
	const Chevron = expanded ? ChevronDown : ChevronRight;

	return (
		<>
			<button
				type="button"
				className={cn(rowButtonClass, 'h-full flex-1 overflow-hidden px-2')}
				aria-expanded={expanded}
				aria-label={`${expanded ? 'Collapse' : 'Expand'} ${dbc.name}`}
				onClick={() => onExpandedChange(dbc.id, !expanded)}
			>
				<Chevron className="size-4 shrink-0 text-muted-foreground" />
				<span className={cn('min-w-0 truncate', dbc.transient && 'italic')}>{dbc.name}</span>
				{dbc.transient && (
					<span className="shrink-0 rounded border border-border/70 bg-muted px-1 py-0.5 text-[9px] leading-none font-medium text-muted-foreground not-italic">
						MF4
					</span>
				)}
			</button>
			{/* Hidden with opacity so keyboard users can still tab to them; always shown on touch. */}
			<div className="flex shrink-0 items-center gap-0.5 pr-0.5 opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100">
				{file && <DbcInformation file={file} />}
				{!dbc.transient && (
					<Button
						data-agent-hidden=""
						variant="ghost-destructive"
						size="icon"
						aria-label={`Delete ${dbc.name}`}
						onClick={() => onRemoveDbc(dbc.id)}
					>
						<Trash2 />
					</Button>
				)}
			</div>
		</>
	);
}

function MessageRow({
	message,
	expanded,
	onExpandedChange
}: RowHandlers & { message: SelectorDbcMessage; expanded: boolean }) {
	const Chevron = expanded ? ChevronDown : ChevronRight;

	return (
		<button
			type="button"
			className={cn(rowButtonClass, 'h-7 w-full px-2 hover:bg-accent hover:text-accent-foreground')}
			aria-expanded={expanded}
			aria-label={`${expanded ? 'Collapse' : 'Expand'} ${message.name}${message.sourceLabel ?? ''}`}
			onClick={() => onExpandedChange(message.key, !expanded)}
		>
			<span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
				<Chevron className="size-4" />
			</span>
			<span className="truncate">{message.name}</span>
			{message.sourceBadges?.map((badge) => (
				<SourceBadge key={badge}>{badge}</SourceBadge>
			))}
		</button>
	);
}

function SignalRow({
	highlighted,
	signal,
	onToggleSignal
}: RowHandlers & {
	signal: Signal;
	highlighted: boolean;
}) {
	const selected = useAppStore((s) => s.selected.get(signal.key));
	const isSelected = selected !== undefined;
	const decodeError = selected?.error ?? null;
	const reason = signal.unavailableReason;
	const toggleId = `signal-toggle-${signal.key}`;
	const showDecodeError = decodeError !== null;
	const labelProps = {
		tabIndex: reason ? 0 : undefined,
		'aria-label': reason ? `${signal.label}: ${reason}` : undefined,
		htmlFor: toggleId,
		className: cn(
			'flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-xs font-normal text-popover-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden',
			highlighted && 'bg-accent ring-1 ring-ring/60 ring-inset',
			reason ? 'cursor-default opacity-50' : 'cursor-pointer'
		)
	};
	const content = (
		<>
			<Checkbox
				id={toggleId}
				checked={isSelected}
				disabled={!!reason && !isSelected}
				aria-describedby={reason ? `${toggleId}-reason` : undefined}
				aria-label={`Plot ${signal.label}`}
				title={showDecodeError ? decodeError : undefined}
				className="grid size-4 shrink-0 place-items-center rounded border border-input outline-none focus-visible:ring-2 focus-visible:ring-ring/50 data-[checked]:border-sidebar-primary data-[checked]:bg-sidebar-primary data-[checked]:text-sidebar-primary-foreground data-[error=true]:border-destructive/50 data-[error=true]:bg-destructive/10 data-[error=true]:text-destructive"
				data-error={showDecodeError}
				onCheckedChange={() => onToggleSignal(signal.key)}
			>
				<CheckboxIndicator>
					<Check className="size-3" />
				</CheckboxIndicator>
			</Checkbox>
			<span className="flex min-w-0 flex-1 items-center gap-2">
				<span className="truncate font-mono" title={signal.label}>
					{signal.signalName}
				</span>
				{showDecodeError ? (
					<CircleAlert className="size-3 shrink-0 text-destructive" aria-label={decodeError} />
				) : (
					selected?.isDecoding && (
						<LoaderCircle
							className="size-3 shrink-0 animate-spin text-muted-foreground"
							aria-label="Decoding signal"
						/>
					)
				)}
			</span>
			{highlighted && (
				<CornerDownLeft aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
			)}
		</>
	);

	if (!reason) return <Label {...labelProps}>{content}</Label>;

	return (
		<Tooltip delay={500}>
			<TooltipTrigger render={<Label {...labelProps} />}>{content}</TooltipTrigger>
			<TooltipContent>{reason}</TooltipContent>
			<span id={`${toggleId}-reason`} className="sr-only">
				{reason}
			</span>
		</Tooltip>
	);
}
