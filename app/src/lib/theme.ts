/**
 * Theme switch (light, dark, system), saved per browser. `system` follows prefers-color-scheme; light and dark set
 * `data-theme` on <html>, which the tokens in styles/tokens.css read.
 */
export type Theme = 'light' | 'dark' | 'system';
const KEY = 'boardapp-theme';

export function loadTheme(): Theme {
	try {
		const v = localStorage.getItem(KEY);
		return v === 'light' || v === 'dark' ? v : 'system';
	} catch {
		return 'system';
	}
}

export function applyTheme(t: Theme): void {
	if (typeof document === 'undefined') return;
	const root = document.documentElement;
	if (t === 'system') root.removeAttribute('data-theme');
	else root.setAttribute('data-theme', t);
}

export function saveTheme(t: Theme): void {
	try {
		if (t === 'system') localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, t);
	} catch {
		/* storage blocked: the choice lasts for this page only */
	}
	applyTheme(t);
}

if (typeof document !== 'undefined') applyTheme(loadTheme());
