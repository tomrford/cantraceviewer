import { describe, expect, it } from 'vitest';

import { yAxisLabel, yAxisUnit } from '@/lib/plot/y-axis';

function signal(key: string, unit = '') {
	return { signal: { key }, unit };
}

describe('yAxisUnit', () => {
	it('reports the unit only when every signal that has one agrees', () => {
		expect(yAxisUnit([signal('a', 'km/h'), signal('b', 'km/h')])).toBe('km/h');
		expect(yAxisUnit([signal('a', 'km/h'), signal('b', '')])).toBe('km/h');
		expect(yAxisUnit([signal('a', 'km/h'), signal('b', 'degC')])).toBeNull();
		expect(yAxisUnit([])).toBeNull();
	});
});

describe('yAxisLabel', () => {
	it('numbers axes from one and appends a shared unit', () => {
		expect(yAxisLabel(0, null)).toBe('Y1');
		expect(yAxisLabel(1, 'degC')).toBe('Y2 · degC');
	});
});
