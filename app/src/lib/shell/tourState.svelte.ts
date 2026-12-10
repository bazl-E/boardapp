/** Whether the onboarding tour (Tour.svelte) is showing; the profile menu sets it to replay the tour. */
export const tourState = $state({ open: false });

export function startTour(): void {
	tourState.open = true;
}
