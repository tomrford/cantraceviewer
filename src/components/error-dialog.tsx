import {
	AlertDialog,
	AlertDialogBackdrop,
	AlertDialogClose,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogTitle
} from '@ui-sdk/react/alert-dialog';

import { buttonVariants } from '@/components/ui/button';

/** Alert shown while `message` is set; both dismissal paths call `onDismiss`. */
export function ErrorDialog({
	title,
	message,
	onDismiss
}: {
	title: string;
	message: string | null;
	onDismiss: () => void;
}) {
	return (
		<AlertDialog
			open={message !== null}
			onOpenChange={(open) => {
				if (!open) onDismiss();
			}}
		>
			<AlertDialogBackdrop />
			<AlertDialogContent className="modal">
				<AlertDialogTitle>{title}</AlertDialogTitle>
				<AlertDialogDescription>{message}</AlertDialogDescription>
				<AlertDialogClose className={buttonVariants({ className: 'justify-self-end' })}>
					OK
				</AlertDialogClose>
			</AlertDialogContent>
		</AlertDialog>
	);
}
