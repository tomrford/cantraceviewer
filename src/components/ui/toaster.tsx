import { Toast, ToastRegion, ToastTitle } from '@ui-sdk/react/toast';

import { toast } from '@/lib/toast';

export function Toaster() {
	return (
		<ToastRegion
			toaster={toast}
			side="bottom"
			align="center"
			className="fixed bottom-4 left-1/2 z-[100] grid w-max max-w-sm -translate-x-1/2 gap-2"
		>
			{() => (
				<Toast className="rounded-lg border bg-popover px-4 py-3 text-xs text-popover-foreground shadow-lg data-[type=error]:text-destructive">
					<ToastTitle />
				</Toast>
			)}
		</ToastRegion>
	);
}
