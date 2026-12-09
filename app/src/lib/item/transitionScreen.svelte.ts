// State of the transition screen (TransitionDialog.svelte, mounted once in the root layout).
import type { TransitionInput, RuleField } from '@boardapp/shared/workflow';
import type { User } from '@boardapp/shared';

export interface TransitionAsk {
	itemKey: string;
	toName: string;
	fields: RuleField[];
	members: User[];
}

export const transitionScreen = $state<{ ask: TransitionAsk | null; resolve: ((v: TransitionInput | null) => void) | null }>({ ask: null, resolve: null });

/** Opens the transition screen; resolves with what the person filled in, or null when they cancel. */
export function askTransition(ask: TransitionAsk): Promise<TransitionInput | null> {
	transitionScreen.resolve?.(null);
	return new Promise((resolve) => {
		transitionScreen.ask = ask;
		transitionScreen.resolve = resolve;
	});
}

export function finishTransition(v: TransitionInput | null) {
	const r = transitionScreen.resolve;
	transitionScreen.ask = null;
	transitionScreen.resolve = null;
	r?.(v);
}
