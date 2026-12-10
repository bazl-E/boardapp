// The per-person item layout as shared state (row 54): the side panel (default) or a centered dialog over a dimmed
// page, kept in this browser (localStorage, every access guarded).
import { itemLayoutKey, loadLayout, type ItemLayout } from './layoutPref';

export type { ItemLayout };

/** The current person's choice. Load it with `loadItemLayout` (from an effect), change it with `setItemLayout`. */
export const layout = $state<{ login: string | null; value: ItemLayout }>({ login: null, value: 'panel' });

/** Read the person's stored choice once per login. Call from an effect, not while rendering. */
export function loadItemLayout(login: string): void {
	if (layout.login === login) return;
	let v: ItemLayout = 'panel';
	try {
		v = loadLayout(localStorage.getItem(itemLayoutKey(login)));
	} catch {
		/* storage blocked: the side panel */
	}
	layout.login = login;
	layout.value = v;
}

export function setItemLayout(login: string, v: ItemLayout): void {
	layout.login = login;
	layout.value = v;
	try {
		localStorage.setItem(itemLayoutKey(login), v);
	} catch {
		/* private window: the choice lasts until reload */
	}
}
