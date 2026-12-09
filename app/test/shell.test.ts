import { describe, expect, it } from 'vitest';
import { isChunkError, RELOAD_GUARD_MS, shouldReload } from '../src/lib/shell/chunkReload';
import { paletteEntries } from '../src/lib/shell/palette';

function memStore() {
	const m = new Map<string, string>();
	return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('chunk reload guard', () => {
	it('recognises lazy chunk failures', () => {
		expect(isChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/_app/immutable/nodes/4.js'))).toBe(true);
		expect(isChunkError(new Error('Importing a module script failed.'))).toBe(true);
		expect(isChunkError(new Error('Network down'))).toBe(false);
	});
	it('reloads once, then not again inside the guard window', () => {
		const s = memStore();
		expect(shouldReload(s, 1_000_000)).toBe(true);
		expect(shouldReload(s, 1_000_000 + 5_000)).toBe(false);
		expect(shouldReload(s, 1_000_000 + RELOAD_GUARD_MS + 1)).toBe(true);
	});
	it('never reloads without storage', () => {
		expect(shouldReload({ getItem: () => { throw new Error('blocked'); }, setItem: () => undefined })).toBe(false);
	});
});

describe('command palette', () => {
	const src = { spaces: [{ key: 'APP', name: 'Web app' }, { key: 'OPS', name: 'Operations' }], filters: [{ id: 'f1', name: 'My open bugs', href: '/s/APP/board?q=x' }], shortcutsOn: true };
	it('offers an item key jump for a known space key', () => {
		expect(paletteEntries('app-12', src)[0]).toMatchObject({ group: 'Work items', href: '/browse/APP-12' });
		expect(paletteEntries('zzz-12', src).some((e) => e.group === 'Work items')).toBe(false);
	});
	it('reads a bare number as a key in the current space', () => {
		expect(paletteEntries('7', { ...src, currentKey: 'OPS' })[0]).toMatchObject({ href: '/browse/OPS-7' });
	});
	it('matches spaces, filters and actions, and always offers search', () => {
		const r = paletteEntries('op', src);
		expect(r[0]).toMatchObject({ group: 'Spaces', label: 'Operations' });
		expect(paletteEntries('bugs', src).map((e) => e.label)).toContain('My open bugs');
		expect(paletteEntries('create', src)[0]).toMatchObject({ action: 'create' });
		expect(r.at(-1)).toMatchObject({ group: 'Search', href: '/search?q=op' });
	});
	it('names the shortcuts toggle by its current state', () => {
		expect(paletteEntries('shortcuts', { ...src, shortcutsOn: false }).map((e) => e.label)).toContain('Turn keyboard shortcuts on');
	});
});
