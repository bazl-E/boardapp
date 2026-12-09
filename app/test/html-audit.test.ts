import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((f) => {
		const p = join(dir, f);
		return statSync(p).isDirectory() ? svelteFiles(p) : p.endsWith('.svelte') ? [p] : [];
	});
}

describe('{@html} audit (REV-21)', () => {
	// renderBody() (item/attachmentHtml.ts) runs sanitize() first, then only rewrites attachment URLs and turns video links into players.
	it('every {@html} in the app goes through sanitize() (DOMPurify)', () => {
		const files = svelteFiles(join(__dirname, '../src'));
		const bad: string[] = [];
		let seen = 0;
		for (const f of files) {
			const src = readFileSync(f, 'utf8');
			for (const m of src.matchAll(/\{@html\s+([^}]*)\}/g)) {
				seen++;
				if (!/^(sanitize|renderBody)\(/.test(m[1]!.trim())) bad.push(`${f}: ${m[0]}`);
			}
		}
		expect(seen).toBeGreaterThan(0);
		expect(bad).toEqual([]);
	});
});
