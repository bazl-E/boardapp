import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every .svelte file under app/src. */
function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((n) => {
		const p = join(dir, n);
		return statSync(p).isDirectory() ? svelteFiles(p) : p.endsWith('.svelte') ? [p] : [];
	});
}

/**
 * Single-choice dropdowns draw our own chevron with room on its right (app.css: `.input`, `.select`, or
 * `.select-on-media`). A native <select> without one of those shows the browser's arrow against the edge, and a side
 * padding utility (px-*, pr-*) would take the chevron's room away.
 */
describe('dropdowns', () => {
	it('every single-choice <select> uses the shared dropdown style and keeps room for the chevron', () => {
		const bad: string[] = [];
		let seen = 0;
		for (const file of svelteFiles(join(__dirname, '../src'))) {
			const text = readFileSync(file, 'utf8');
			for (const m of text.matchAll(/<select\b/g)) {
				// The tag's own attributes come before its first option or {#each}.
				const rest = text.slice(m.index!, m.index! + 1500);
				const head = rest.slice(0, Math.min(...['<option', '{#each', '</select>'].map((s) => (rest.indexOf(s) + 1 || 1501) - 1)));
				seen++;
				if (/\smultiple\b/.test(head)) continue;
				const cls = (head.match(/\sclass="([^"]*)"/)?.[1] ?? '').split(/\s+/);
				const line = text.slice(0, m.index).split('\n').length;
				if (!cls.some((c) => c === 'input' || c === 'select' || c === 'select-on-media')) bad.push(`${file}:${line} has no dropdown style`);
				if (cls.some((c) => /^(px|pr|p)-/.test(c))) bad.push(`${file}:${line} sets side padding (${cls.filter((c) => /^(px|pr|p)-/.test(c)).join(' ')})`);
			}
		}
		expect(seen).toBeGreaterThan(100);
		expect(bad).toEqual([]);
	});
});
