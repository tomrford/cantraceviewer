import { Popover, PopoverContent, PopoverDescription, PopoverTitle } from '@ui-sdk/react/popover';

import { Button } from '@/components/ui/button';
import { WALKTHROUGH_STEPS, type WalkthroughStep } from '@/lib/walkthrough';
import { advanceWalkthrough } from '@/store/app-shell';
import { useAppStore } from '@/store/store';

export function Walkthrough() {
	const stepId = useAppStore((s) => s.walkthroughStepId);
	const stepIndex = WALKTHROUGH_STEPS.findIndex((step) => step.id === stepId);
	if (stepIndex < 0) return null;
	return <WalkthroughPanel step={WALKTHROUGH_STEPS[stepIndex]} stepIndex={stepIndex} />;
}

function WalkthroughPanel({ step, stepIndex }: { step: WalkthroughStep; stepIndex: number }) {
	return (
		<Popover
			open
			// Keep the tour open while the user interacts with its target.
			onOpenChange={(_open, details) => {
				details.cancel();
			}}
		>
			<PopoverContent
				anchor={`[data-walkthrough-target="${step.target}"]`}
				side={step.side}
				align={step.align}
				sideOffset={12}
				collisionPadding={8}
				aria-modal="false"
				initialFocus="content"
				finalFocus="none"
				className="z-[80] grid w-[min(20rem,calc(100vw-1rem))] gap-3 rounded-lg border border-border/60 bg-popover/95 p-4 text-popover-foreground shadow-md outline-hidden backdrop-blur-md"
			>
				<div className="grid gap-1" aria-live="polite">
					<div className="text-xs text-muted-foreground">
						Step {stepIndex + 1} of {WALKTHROUGH_STEPS.length}
					</div>
					<PopoverTitle className="text-sm font-medium">{step.title}</PopoverTitle>
					<PopoverDescription className="text-xs/relaxed text-muted-foreground">
						{step.description}
					</PopoverDescription>
				</div>

				<div className="flex justify-end">
					<Button size="lg" onClick={advanceWalkthrough}>
						{stepIndex === WALKTHROUGH_STEPS.length - 1 ? 'Finish' : 'Next'}
					</Button>
				</div>
			</PopoverContent>
		</Popover>
	);
}
