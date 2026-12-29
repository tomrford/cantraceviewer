// Same sequence and clock boundaries in Node, the browser and the browser Worker client.
export async function measure(client, input, spec, worker) {
	const dbc = spec.dbc && (await client.openDbc(spec.dbc)).handle;
	const { message, source, signals } = spec;
	function decode(signal) {
		return dbc
			? client.getSignalValues(dbc, trace.handle, message, signal, source)
			: client.getMf4SignalValues(trace.handle, signal);
	}
	const bytes = worker ? input.buffer : input;
	const type = dbc ? 'asc' : 'mf4';

	const start = performance.now();
	const trace = await client.openTrace(type, bytes);
	const opened = performance.now();
	const firstSeries = await decode(signals[0]);
	const first = performance.now();
	const results = [firstSeries];
	for (let i = 1; i < signals.length; i++) results.push(await decode(signals[i]));
	const all = results.length === 1 ? first : performance.now();
	const repeatMs = [];
	for (let i = 0; i < 5; i++) {
		const before = performance.now();
		const series = await decode(signals[0]);
		repeatMs.push(performance.now() - before);
		if (
			series.values.length !== spec.samples ||
			series.timesMs.length !== spec.samples ||
			series.values.at(-1) !== firstSeries.values.at(-1)
		)
			throw new Error('repeat mismatch');
	}

	const { validMessageCount: validFrames, rawMessages, skippedLineCount } = trace.metadata;
	if (
		validFrames !== spec.frames ||
		rawMessages.length !== spec.buckets ||
		skippedLineCount ||
		(worker && input.byteLength !== 0)
	)
		throw new Error(
			`unexpected trace or transfer: ${spec.name} ${validFrames} ${rawMessages.length}`
		);
	let outputBytes = 0;
	for (const [index, { timesMs, values }] of results.entries()) {
		outputBytes += timesMs.byteLength + values.byteLength;
		if (timesMs.length !== spec.samples || values.length !== spec.samples)
			throw new Error('sample count mismatch');
		for (let i = 0; i < values.length; i++) {
			const mismatch = spec.first
				? i === 0 && (timesMs[i] !== spec.first[0] || values[i] !== spec.first[1])
				: timesMs[i] !== i * spec.buckets || values[i] !== ((i + index) & 255);
			if (
				mismatch ||
				!Number.isFinite(values[i]) ||
				!Number.isFinite(timesMs[i]) ||
				(i > 0 && timesMs[i] < timesMs[i - 1])
			)
				throw new Error(`${spec.name} bad sample ${index}/${i}`);
		}
	}
	return {
		validFrames,
		samplesPerSignal: firstSeries.values.length,
		outputBytes,
		firstOutputBytes: firstSeries.values.byteLength + firstSeries.timesMs.byteLength,
		openMs: opened - start,
		firstMs: first - opened,
		openFirstMs: first - start,
		openAllMs: all - start,
		repeatMs
	};
}
