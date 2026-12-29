import { Button as Primitive } from '@ui-sdk/react/button';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/utils';

export const buttonVariants = cva(
	'inline-flex shrink-0 items-center justify-center gap-1 rounded-md border border-transparent text-xs font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-4',
	{
		variants: {
			variant: {
				default: 'bg-primary text-primary-foreground hover:bg-primary/80',
				outline: 'border-border hover:bg-input/50 aria-expanded:bg-muted dark:bg-input/30',
				secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
				ghost: 'hover:bg-muted hover:text-foreground aria-expanded:bg-muted',
				destructive: 'bg-destructive/10 text-destructive hover:bg-destructive/20',
				'ghost-destructive': 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
			},
			size: {
				default: 'h-7 px-2',
				lg: 'h-8 px-2.5',
				icon: 'size-7',
				'icon-xs': 'size-5 rounded-sm',
				'icon-lg': 'size-8'
			}
		},
		defaultVariants: { variant: 'default', size: 'default' }
	}
);

export function Button({
	className,
	variant,
	size,
	...props
}: React.ComponentProps<typeof Primitive> & VariantProps<typeof buttonVariants>) {
	return <Primitive className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
