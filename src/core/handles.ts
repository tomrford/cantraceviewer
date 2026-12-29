import type { DbcHandle, TraceHandle } from './types.ts';

export type HandleKind = 'dbc' | 'trace';

type HandleFor = { dbc: DbcHandle; trace: TraceHandle };

export type HandleRegistry<Payloads extends Record<HandleKind, unknown>> = {
	issue<K extends HandleKind>(kind: K, payload: Payloads[K]): HandleFor[K];
	payload<K extends HandleKind>(kind: K, handle: HandleFor[K]): Payloads[K];
	release<K extends HandleKind>(kind: K, handle: HandleFor[K]): Payloads[K] | null;
	releaseAll(): Payloads[HandleKind][];
};

export function createHandleRegistry<
	Payloads extends Record<HandleKind, unknown>
>(): HandleRegistry<Payloads> {
	type AnyPayload = Payloads[HandleKind];
	// Per-client keys survive object spread and proxies. A missing token in the live
	// map then means already closed, without retaining a record for every past handle.
	const keys = { dbc: Symbol('dbc'), trace: Symbol('trace') };
	const live = { dbc: new Map<symbol, AnyPayload>(), trace: new Map<symbol, AnyPayload>() };

	function tokenFor(kind: HandleKind, handle: unknown): symbol {
		const token = (handle as Record<symbol, unknown>)?.[keys[kind]];
		if (typeof token !== 'symbol') throw new Error(`${kind} handle does not belong to this client`);
		return token;
	}

	return {
		issue(kind, payload) {
			const token = Symbol();
			live[kind].set(token, payload);
			return { [keys[kind]]: token } as unknown as HandleFor[typeof kind];
		},
		payload(kind, handle) {
			const token = tokenFor(kind, handle);
			if (!live[kind].has(token)) throw new Error(`${kind} handle is closed`);
			return live[kind].get(token) as Payloads[typeof kind];
		},
		release(kind, handle) {
			const token = tokenFor(kind, handle);
			const payload = live[kind].get(token);
			return live[kind].delete(token) ? (payload as Payloads[typeof kind]) : null;
		},
		releaseAll() {
			const payloads = [...live.dbc.values(), ...live.trace.values()];
			live.dbc.clear();
			live.trace.clear();
			return payloads;
		}
	};
}
