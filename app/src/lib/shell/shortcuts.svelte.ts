// The "keyboard shortcuts" setting: when off, single-key shortcuts (c, /, j, k, ? and the like) do nothing.
// Ctrl or Cmd combinations (the command palette) keep working. Stored per browser.

const KEY = 'boardapp-shortcuts-off';

function read(): boolean {
	try {
		return localStorage.getItem(KEY) !== '1';
	} catch {
		return true;
	}
}

export const shortcuts = $state({ enabled: typeof window === 'undefined' ? true : read() });

export function setShortcutsEnabled(on: boolean) {
	shortcuts.enabled = on;
	try {
		if (on) localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, '1');
	} catch {
		/* private mode: the setting lasts for this page only */
	}
}

/** A plain single-character key press outside a text field: what the setting turns off. */
export function isSingleKeyShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'target'>): boolean {
	if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1 || e.key === ' ') return false;
	const t = e.target as HTMLElement | null;
	return !(t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)));
}
