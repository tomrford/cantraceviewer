import './app.css';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { toast } from 'sonner';

import { App } from '@/app';
import { refuseStrayFileDrops } from '@/lib/file-drop';
import { detectPlotRenderer } from '@/lib/plot/plot-chart';
import { mountWebMcp } from '@/lib/webmcp';
import { loadDbcLibrary } from '@/store/dbc-files';
import { connectPreferences } from '@/store/preferences';

// One-time browser startup. The prerender loads src/server.tsx instead, so none of this runs there.
connectPreferences();
void detectPlotRenderer();
void loadDbcLibrary();
mountWebMcp();
refuseStrayFileDrops();

const container = document.getElementById('app');
if (!container) throw new Error('missing #app container');

const app = (
	<StrictMode>
		<App />
	</StrictMode>
);

if (container.firstElementChild) hydrateRoot(container, app);
else createRoot(container).render(app);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
	enableOfflineUse().catch((error) => console.warn('Offline setup failed.', error));
}

async function enableOfflineUse() {
	const workers = navigator.serviceWorker;
	if (!workers.controller) {
		// Registration alone can succeed even if downloading a required file fails.
		workers.addEventListener(
			'controllerchange',
			() => {
				if (workers.controller) toast.success('Ready for offline use.');
			},
			{ once: true }
		);
	}
	await workers.register('/sw.js', { updateViaCache: 'none' });
}
