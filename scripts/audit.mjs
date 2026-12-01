import { spawnSync } from 'node:child_process';

// GHSA-ghv9-86vm-4v8m is fixed in cross-spawn 7.1.x (published 2026-11-28/29); temporary ignore until it clears the 3-day minimumReleaseAge.
const audits = [
	['bun', ['audit', '--ignore=GHSA-ghv9-86vm-4v8m']],
	['cargo', ['audit', '--file', 'wasm/Cargo.lock']]
];

for (const [command, args] of audits) {
	const result = spawnSync(command, args, { stdio: 'inherit' });
	if (result.error) console.error(result.error.message);
	if (result.status !== 0) process.exitCode = 1;
}
