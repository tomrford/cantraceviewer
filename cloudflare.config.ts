import { defineConfig } from 'cf/config';

export default defineConfig({
	worker: {
		name: 'cantraceviewer',
		compatibilityDate: '2026-05-01',
		workersDev: true,
		previewUrls: true
	}
});
