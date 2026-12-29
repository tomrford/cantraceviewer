import { createSearchIndex, type SearchIndex, searchIndex } from '@/lib/search-index';
import type { Signal } from '@/lib/signal';

export type SelectorDbcMessage = {
	key: string;
	name: string;
	sourceLabel?: string;
	sourceBadges?: string[];
	signals: Signal[];
};

export type SelectorDbcFile = {
	id: string;
	name: string;
	messages: SelectorDbcMessage[];
	transient: boolean;
};

export type SignalResult = {
	value: string;
	label: string;
	disabled: boolean;
	source: string;
	signal: Signal;
};

export type SelectorSearchIndex = {
	dbc: SelectorDbcFile;
	signals: SearchIndex<SignalResult>;
};

export type SelectorListRow =
	| { kind: 'dbc'; key: string; dbc: SelectorDbcFile; expanded: boolean }
	| { kind: 'message'; key: string; message: SelectorDbcMessage; expanded: boolean }
	| { kind: 'signal'; key: string; signal: Signal };

export function buildSelectorSearchIndexes(files: SelectorDbcFile[]): SelectorSearchIndex[] {
	return files.map((dbc) => {
		const signals = dbc.messages.flatMap<SignalResult>((message) =>
			message.signals.map((signal) => ({
				value: signal.key,
				label: signal.label,
				disabled: !!signal.unavailableReason,
				source: dbc.name,
				signal
			}))
		);

		return {
			dbc,
			signals: createSearchIndex(
				signals,
				({ label }) => label,
				({ signal }) => signal.arbitrationId
			)
		};
	});
}

export function searchSignals(
	indexes: readonly SelectorSearchIndex[],
	query: string,
	hideUnavailable: boolean,
	selected: ReadonlySet<string> | null
): SignalResult[] {
	const hits: SignalResult[] = [];
	for (const { signals } of indexes) {
		for (const item of searchIndex(signals, query)) {
			if (hideUnavailable && item.disabled) continue;
			if (selected && !selected.has(item.value)) continue;
			hits.push(item);
		}
	}
	return hits;
}

export function selectorRows(
	indexes: readonly SelectorSearchIndex[],
	expansion: ReadonlySet<string>,
	hideUnavailable: boolean
): SelectorListRow[] {
	const rows: SelectorListRow[] = [];
	const available = (signal: Signal) => !signal.unavailableReason;
	for (const { dbc } of indexes) {
		if (hideUnavailable && !dbc.messages.some((m) => m.signals.some(available))) continue;
		const dbcExpanded = expansion.has(dbc.id);
		rows.push({ kind: 'dbc', key: `dbc:${dbc.id}`, dbc, expanded: dbcExpanded });
		if (!dbcExpanded) continue;
		for (const message of dbc.messages) {
			if (hideUnavailable ? !message.signals.some(available) : !message.signals.length) continue;
			const expanded = expansion.has(message.key);
			rows.push({ kind: 'message', key: `message:${message.key}`, message, expanded });
			if (!expanded) continue;
			for (const signal of message.signals) {
				if (hideUnavailable && !available(signal)) continue;
				rows.push({ kind: 'signal', key: `signal:${signal.key}`, signal });
			}
		}
	}
	return rows;
}
