export function lttbSample(
	x: Float64Array,
	y: Float64Array,
	start: number,
	end: number,
	count: number
) {
	const length = end - start;
	if (length <= count) {
		return { x: x.slice(start, end), y: y.slice(start, end) };
	}

	const outX = new Float64Array(count);
	const outY = new Float64Array(count);
	outX[0] = x[start];
	outY[0] = y[start];

	const bucketSize = (length - 2) / (count - 2);
	let selected = start;

	for (let bucket = 0; bucket < count - 2; bucket++) {
		const bucketStart = start + 1 + Math.floor(bucket * bucketSize);
		const bucketEnd =
			bucket === count - 3 ? end - 1 : start + 1 + Math.floor((bucket + 1) * bucketSize);

		const nextStart = bucketEnd;
		const nextEnd = Math.min(start + 1 + Math.floor((bucket + 2) * bucketSize), end);
		let nextLength = 0;
		let avgX = 0;
		let avgY = 0;
		for (let i = nextStart; i < nextEnd; i++) {
			if (!Number.isFinite(y[i])) break;
			nextLength++;
			avgX += x[i];
			avgY += y[i];
		}
		if (nextLength) {
			avgX /= nextLength;
			avgY /= nextLength;
		} else {
			avgX = x[bucketEnd - 1];
			avgY = y[bucketEnd - 1];
		}

		const anchor = Number.isFinite(y[selected]) ? selected : bucketStart;
		const anchorX = x[anchor];
		const anchorY = y[anchor];
		let maxArea = -1;
		let chosen = bucketStart;
		for (let i = bucketStart; i < bucketEnd; i++) {
			// A gap takes precedence over a peak. No two retained finite samples
			// may form a segment across missing data, even with many gaps per bucket.
			if (!Number.isFinite(y[i])) {
				chosen = i;
				break;
			}
			const area = Math.abs(
				(anchorX - avgX) * (y[i] - anchorY) - (anchorX - x[i]) * (avgY - anchorY)
			);
			if (area > maxArea) {
				maxArea = area;
				chosen = i;
			}
		}

		outX[bucket + 1] = x[chosen];
		outY[bucket + 1] = y[chosen];
		selected = chosen;
	}

	outX[count - 1] = x[end - 1];
	outY[count - 1] = y[end - 1];
	return { x: outX, y: outY };
}
