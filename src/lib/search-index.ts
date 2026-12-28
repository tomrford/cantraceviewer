export type SearchIndex<T> = {
	items: T[];
	entries: Array<{ item: T; haystack: string; identifier: string | null }>;
};

/** `getSearchIdentifier` must return lowercase hex without leading zeros, like `toString(16)`. */
export function createSearchIndex<T>(
	items: T[],
	getSearchText: (item: T) => string,
	getSearchIdentifier: (item: T) => string | null | undefined = () => null
): SearchIndex<T> {
	return {
		items,
		entries: items.map((item) => ({
			item,
			haystack: normalizeSearchText(getSearchText(item)),
			identifier: getSearchIdentifier(item) ?? null
		}))
	};
}

export function searchIndex<T>(index: SearchIndex<T>, query: string, limit = Infinity): T[] {
	const terms = normalizeSearchText(query)
		.split(/[\s\p{P}]+/u)
		.map((term) => term.replace(/^0x(?=[0-9a-f]+$)/u, ''))
		.filter(Boolean)
		.map((text) => ({ text, id: canonicalHexId(text) }));
	if (!terms.length) return index.items.length <= limit ? index.items : index.items.slice(0, limit);

	const hits: T[] = [];
	entries: for (const { item, haystack, identifier } of index.entries) {
		for (const { text, id } of terms) {
			if (haystack.includes(text)) continue;
			if (!identifier || !id) continue entries;
			if (id.length < 3 ? identifier !== id : !identifier.includes(id)) continue entries;
		}
		hits.push(item);
		if (hits.length === limit) break;
	}
	return hits;
}

function normalizeSearchText(text: string): string {
	return text
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase();
}

function canonicalHexId(text: string): string | null {
	if (!/^[0-9a-f]+$/u.test(text)) return null;
	return text.replace(/^0+/u, '') || '0';
}
