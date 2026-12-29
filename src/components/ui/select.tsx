import {
	Select,
	SelectContent,
	SelectItem,
	SelectItemIndicator,
	SelectTrigger,
	SelectValue
} from '@ui-sdk/react/select';
import { Check, ChevronDown } from 'lucide-react';

export function Choice<T extends string>({
	items,
	value,
	onValueChange,
	...trigger
}: {
	items: readonly { label: string; value: T }[];
	value: T;
	onValueChange: (value: T) => void;
	className: string;
	id?: string;
	'aria-label'?: string;
}) {
	return (
		<Select
			value={value}
			onValueChange={(next) => {
				if (next !== null) onValueChange(next);
			}}
		>
			<SelectTrigger {...trigger}>
				<SelectValue />
				<ChevronDown className="size-4 text-muted-foreground" />
			</SelectTrigger>
			<SelectContent sideOffset={4}>
				{items.map((item) => (
					<SelectItem key={item.value} value={item.value} label={item.label}>
						{item.label}
						<SelectItemIndicator className="ml-auto">
							<Check className="size-3.5" />
						</SelectItemIndicator>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
