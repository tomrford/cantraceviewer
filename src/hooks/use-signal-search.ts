import { createListbox, definePrimitive, isComposing } from '@ui-sdk/core';
import {
	type FocusEvent,
	type KeyboardEvent,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useState
} from 'react';
import { useShallow } from 'zustand/react/shallow';

import { type SelectorListRow, selectorRows } from '@/lib/selector-list';
import type { Signal } from '@/lib/signal';
import { useAppStore } from '@/store/store';

type SearchOptions = {
	open: boolean;
	query: string;
	activeOnly: boolean;
	hideUnavailable: boolean;
	expansion: ReadonlySet<string>;
	collapsedWhileFiltering: ReadonlySet<string>;
	onToggle: (key: string) => void;
};

// Supply the complete result set, including rows outside the virtual window.
// The tree owns the controls and announcements. The SDK owns keyboard movement.
const signalList = definePrimitive({
	name: 'signal-list',
	asleep: () => true,
	options: { rows: 'value' },
	state: (_options: { rows: SelectorListRow[] }) => ({ highlighted: null as string | null }),
	api(context) {
		const items: string[] = [];
		context.options().rows.forEach((row, index) => {
			if (row.kind === 'signal' && !row.signal.unavailableReason) items.push(String(index));
		});
		return createListbox(context, {
			key: 'highlighted',
			focus: 'virtual',
			items: () => items,
			loop: () => false
		});
	},
	slots: () => ({})
});

function targetIndex(rows: SelectorListRow[], cursor: Signal | null) {
	const index = cursor
		? rows.findIndex(
				(row) => row.kind === 'signal' && row.signal === cursor && !cursor.unavailableReason
			)
		: -1;
	return index >= 0
		? index
		: rows.findIndex((row) => row.kind === 'signal' && !row.signal.unavailableReason);
}

/** Keep focus in the filter. Only signals in the expanded, filtered tree are keyboard targets. */
export function useSignalSearch({
	open,
	query,
	activeOnly,
	hideUnavailable,
	expansion,
	collapsedWhileFiltering,
	onToggle
}: SearchOptions) {
	const indexes = useAppStore((s) => (open ? s.selectorSearchIndexes : null));
	const selectedKeys = useAppStore(
		useShallow((s) => (open && activeOnly ? new Set(s.selected.keys()) : null))
	);
	const searchRows = useCallback(
		(text: string) => {
			if (!indexes) return [];
			return selectorRows(indexes, {
				query: text,
				activeOnly,
				hideUnavailable,
				isSignalSelected: (key) => selectedKeys?.has(key) ?? false,
				isExpanded:
					text.trim() || activeOnly
						? (key) => !collapsedWhileFiltering.has(key)
						: (key) => expansion.has(key)
			});
		},
		[indexes, activeOnly, hideUnavailable, selectedKeys, expansion, collapsedWhileFiltering]
	);
	// Moving the highlight must not search the catalogue again.
	const rows = useMemo(() => searchRows(query), [searchRows, query]);
	const id = useId();
	const list = useMemo(() => signalList({ id, rows }), [id, rows]);
	useEffect(() => list.destroy, [list]);

	const [focused, setFocused] = useState(false);
	const [cursor, setCursor] = useState<Signal | null>(null);
	const highlight = focused && query.trim() ? targetIndex(rows, cursor) : -1;
	const row = rows[highlight];
	const signal = row?.kind === 'signal' ? row.signal : null;
	const selected = useAppStore((s) => signal !== null && s.selected.has(signal.key));

	function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
		const { key, currentTarget } = event;
		if (!['Enter', 'ArrowDown', 'ArrowUp', 'PageUp', 'PageDown'].includes(key)) return;
		if (isComposing(event.nativeEvent) || event.altKey || event.ctrlKey || event.shiftKey) return;
		if (event.metaKey && key === 'Enter') return;
		if (!currentTarget.value.trim()) return;
		// A key can arrive before the deferred search commits. Resolve it against the new text.
		const matches = currentTarget.value === query ? rows : searchRows(currentTarget.value);
		const index = matches === rows ? highlight : targetIndex(matches, cursor);
		const target = matches[index];
		if (target?.kind !== 'signal') return;
		event.preventDefault();
		if (key === 'Enter') {
			if (event.repeat) return;
			onToggle(target.signal.key);
			currentTarget.select();
		} else {
			const current = matches === rows ? list : signalList({ id, rows: matches });
			current.api.highlight(String(index));
			const next = matches[Number(current.api.keydown(event.nativeEvent))];
			if (current !== list) current.destroy();
			if (next?.kind === 'signal') setCursor(next.signal);
		}
	}

	return {
		rows,
		highlight,
		onKeyDown,
		onFocus(event: FocusEvent<HTMLInputElement>) {
			setFocused(true);
			event.currentTarget.select();
		},
		onBlur() {
			setFocused(false);
		},
		resetCursor() {
			setCursor(null);
		},
		announcement: signal ? `${signal.label}. Enter to ${selected ? 'remove' : 'add'}.` : ''
	};
}
