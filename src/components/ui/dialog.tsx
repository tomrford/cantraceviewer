import { DialogBackdrop, DialogClose, DialogContent as Content } from '@ui-sdk/react/dialog';
import { X } from 'lucide-react';

import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export {
	Dialog,
	DialogClose,
	DialogTrigger,
	DialogDescription,
	DialogTitle
} from '@ui-sdk/react/dialog';

export function DialogContent({
	className,
	children,
	showClose = true,
	...props
}: Omit<React.ComponentProps<typeof Content>, 'children'> & {
	children: React.ReactNode;
	showClose?: boolean;
}) {
	return (
		<>
			<DialogBackdrop />
			<Content className={cn('modal', className)} {...props}>
				{children}
				{showClose && (
					<DialogClose
						className={cn(
							buttonVariants({ variant: 'ghost', size: 'icon' }),
							'absolute top-3 right-3'
						)}
						aria-label="Close"
					>
						<X />
					</DialogClose>
				)}
			</Content>
		</>
	);
}
