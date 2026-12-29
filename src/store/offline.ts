import { update } from '@/store/store';

export async function connectOfflineAccess(): Promise<void> {
	if (!('serviceWorker' in navigator)) return;

	const workers = navigator.serviceWorker;
	const showController = () =>
		update({ offlineStatus: workers.controller ? 'ready' : 'unavailable' });
	workers.addEventListener('controllerchange', showController);
	update({ offlineStatus: workers.controller ? 'ready' : 'preparing' });
	try {
		const registration = await workers.register('/sw.js', { updateViaCache: 'none' });
		const worker = registration.active ?? registration.waiting ?? registration.installing;
		if (!worker) return showController();
		// Only follow setup. A later update retiring this worker isn't an install failure.
		const check = () => {
			if (worker.state === 'activated') return update({ offlineStatus: 'ready' });
			if (worker.state === 'redundant') return showController();
			worker.addEventListener('statechange', check, { once: true });
		};
		check();
	} catch (error) {
		showController();
		console.warn('Offline setup failed.', error);
	}
}
