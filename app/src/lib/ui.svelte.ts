import type { Item, Me, SpaceDetail } from '@boardapp/shared';
import { getContext, setContext } from 'svelte';
import type { CreateLinkKind } from './item/createPrefs';

/** App-wide UI state (not server data). */
export const ui = $state({
	createOpen: false,
	createDefaults: {} as {
		sprintId?: string | null;
		statusId?: string | null;
		parentId?: string | null;
		type?: string;
		/** Linked items filled in (an item's link form, "Create new"): kinds read from the new item's side. */
		links?: { kind: CreateLinkKind; id: string; key: string }[];
	},
	sidebarCollapsed: false,
	drawerOpen: false,
	searchFocus: 0,
	online: typeof navigator === 'undefined' ? true : navigator.onLine,
	me: null as Me | null,
	shortcutsOpen: false
});

export function openCreate(defaults: (typeof ui)['createDefaults'] = {}) {
	ui.createDefaults = defaults;
	ui.createOpen = true;
}

export interface SpaceCtx {
	readonly key: string;
	readonly sid: string | undefined;
	readonly space: SpaceDetail | undefined;
	readonly items: Item[] | undefined;
	readonly itemsLoading: boolean;
	readonly itemsError: unknown;
	readonly canWrite: boolean;
	readonly isAdmin: boolean;
	refetchItems(): void;
	/** ids of cards to flash, with who changed them */
	readonly flashes: Map<string, string>;
}

const KEY = Symbol('space');
export const setSpaceCtx = (c: SpaceCtx) => setContext(KEY, c);
export const getSpaceCtx = () => getContext<SpaceCtx>(KEY);

/** True when focus is in a field where typing should not trigger shortcuts. */
export function isTyping(e: KeyboardEvent): boolean {
	const t = e.target as HTMLElement | null;
	if (!t) return false;
	return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
}
