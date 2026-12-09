// Guard: the app must never use the browser's native confirm(), alert() or prompt(). Some embedded browsers
// block them (confirm() returns false at once), which silently cancelled "Delete sprint". Use confirmDialog()
// from #lib/ui/confirm or a toast instead.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
// A bare call or one through window/globalThis/self; method calls such as foo.confirm( or confirmDialog( do not match.
const NATIVE = /(?:^|[^\w.$])(?:(?:window|globalThis|self)\s*\.\s*)?(confirm|alert|prompt)\s*\(/;

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((n) => {
		const p = join(dir, n);
		if (statSync(p).isDirectory()) return files(p);
		return /\.(svelte|ts|js)$/.test(n) ? [p] : [];
	});
}

function stripComments(code: string): string {
	return code
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

describe('native browser dialogs', () => {
	it('detects the patterns it guards against', () => {
		for (const bad of ['if (!confirm("x")) return;', 'window.alert(1)', 'const v = prompt("Name")', 'globalThis.confirm(m)'])
			expect(NATIVE.test(bad), bad).toBe(true);
		for (const ok of ['await confirmDialog({ title })', 'thing.confirm()', 'onConfirm()', 'reconfirm(x)'])
			expect(NATIVE.test(ok), ok).toBe(false);
	});

	it('are not used anywhere in app/src', () => {
		const hits: string[] = [];
		for (const f of files(SRC)) {
			stripComments(readFileSync(f, 'utf8'))
				.split('\n')
				.forEach((line, i) => {
					if (NATIVE.test(line)) hits.push(`${relative(SRC, f)}:${i + 1}: ${line.trim()}`);
				});
		}
		expect(hits, 'Use confirmDialog() from #lib/ui/confirm or a toast instead').toEqual([]);
	});
});
