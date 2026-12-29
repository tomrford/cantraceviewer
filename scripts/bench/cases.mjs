import { readFileSync } from 'node:fs';

const fixture = (name) => readFileSync('wasm/tests/fixtures/' + name);
const signals = Array.from({ length: 8 }, (_, i) => 'byte' + i);
const dbc =
	'BO_ 288 Data: 8 ECU\n' +
	signals
		.map((name, i) => ' SG_ ' + name + ' : ' + 8 * i + '|8@1+ (1,0) [0|255] "" ECU\n')
		.join('');
const seed = 153;
const target = {
	message: { canId: 288, isExtended: false, sizeBytes: 8 },
	source: { channel: 1, direction: 'rx' }
};

export function* cases() {
	yield {
		name: 'agentic-demo',
		...target,
		input: fixture('agentic-demo.asc'),
		dbc: fixture('agentic-demo.dbc').toString(),
		frames: 1506,
		buckets: 6,
		samples: 251,
		signals: ['vehicle_speed'],
		first: [10, 100]
	};
	yield {
		name: 'source-selection',
		input: fixture('source-selection.asc'),
		dbc: fixture('source-selection.dbc').toString(),
		frames: 15,
		buckets: 13,
		samples: 2,
		signals: ['Value'],
		first: [0, 20],
		message: { canId: 256, isExtended: false, sizeBytes: 1 },
		source: { channel: 2, direction: 'rx' }
	};
	yield {
		name: 'decoded-channels',
		input: fixture('mf4/decoded-channels.mf4'),
		frames: 0,
		buckets: 0,
		samples: 3,
		signals: [0],
		first: [100, 12.5]
	};
	for (const frames of [100_000, 1_000_000]) {
		yield synthetic(frames, 1, 1, false);
		yield synthetic(frames, 1, 1, true);
		yield synthetic(frames, 512, 1, false);
		yield synthetic(frames, 1, 8, false);
		yield synthetic(frames, 512, 8, true);
	}
}

function synthetic(frames, ids, sources, shuffle) {
	const order = Uint32Array.from({ length: frames }, (_, i) => i);
	let state = seed;
	if (shuffle) {
		for (let i = frames - 1; i > 0; i--) {
			state ^= state << 13;
			state ^= state >>> 17;
			state ^= state << 5;
			const j = Math.floor(((state >>> 0) * (i + 1)) / 2 ** 32);
			[order[i], order[j]] = [order[j], order[i]];
		}
	}

	// Generate the same records for ordered and shuffled runs. Vary the payload within each bucket.
	const buckets = ids * sources;
	const payload = Array.from({ length: 256 }, (_, i) =>
		signals.map((_, j) => ((i + j) & 255).toString(16).padStart(2, '0')).join(' ')
	);
	const header = 'base hex timestamps absolute\n';
	// 48 ASCII bytes per record for this matrix (six-digit ms, single-digit channels).
	const input = Buffer.alloc(header.length + frames * 48);
	let offset = input.write(header);
	for (const i of order) {
		const time = String(i).padStart(6, '0');
		const id = (0x120 + (i % ids)).toString(16);
		const source = Math.floor(i / ids) % sources;
		const data = payload[(Math.floor(i / buckets) + source + (i % ids)) % 256];
		offset += input.write(
			`${time.slice(0, 3)}.${time.slice(3)}000 ${1 + (source >> 1)} ${id} ${source % 2 ? 'Tx' : 'Rx'} d 8 ${data}\n`,
			offset
		);
	}
	return {
		name: `${frames}-${shuffle ? 'shuffled' : 'ordered'}-${ids}ids-${sources}sources`,
		...target,
		input: input.subarray(0, offset),
		dbc,
		seed: shuffle ? seed : null,
		frames,
		buckets,
		samples: Math.ceil(frames / buckets),
		signals: buckets === 1 ? signals : [signals[0]]
	};
}
