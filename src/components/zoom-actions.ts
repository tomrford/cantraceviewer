import { Expand, Minus, Plus } from 'lucide-react';

import { resetZoom, zoomIn, zoomOut } from '@/store/plot-view';

export const zoomActions = [
	{ action: 'zoomIn', Icon: Plus, run: zoomIn },
	{ action: 'zoomOut', Icon: Minus, run: zoomOut },
	{ action: 'resetZoom', Icon: Expand, run: resetZoom }
] as const;
