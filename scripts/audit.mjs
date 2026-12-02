import { spawnSync } from 'node:child_process';

// GHSA-37g9-w4hg-h9qr is fixed in ws 8.23.0, and wrangler's miniflare still pins ws 8.21.0.
const audits = [
	['bun', ['audit', '--ignore=GHSA-37g9-w4hg-h9qr']],
	['cargo', ['audit', '--file', 'wasm/Cargo.lock']]
];

for (const [command, args] of audits) {
	const result = spawnSync(command, args, { stdio: 'inherit' });
	if (result.error) console.error(result.error.message);
	if (result.status !== 0) process.exitCode = 1;
}
