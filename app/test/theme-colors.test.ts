// Guard: app.css resets Tailwind's palette (`--color-*: initial`) and defines its own colors. A utility such as
// bg-white/25 or text-red-500 whose color is not defined there compiles to nothing, silently: the video time bar
// was invisible on real use because bg-white was missing. Every palette color the source uses must be in @theme.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const PALETTE = [
	'white', 'black', 'slate', 'gray', 'zinc', 'neutral', 'stone', 'red', 'orange', 'amber', 'yellow', 'lime', 'green',
	'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose'
];
const PREFIX = '(?:bg|text|border(?:-[trblxy])?|ring|ring-offset|outline|accent|caret|fill|stroke|from|via|to|divide|placeholder|decoration|shadow)';
const USE = new RegExp(`(?<![\\w-])${PREFIX}-(${PALETTE.join('|')})(?:-(\\d{2,3}))?(?:/\\d+)?(?![\\w-])`, 'g');

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((n) => {
		const p = join(dir, n);
		if (statSync(p).isDirectory()) return files(p);
		return /\.(svelte|ts|js)$/.test(n) ? [p] : [];
	});
}

/** `--color-x` names defined in the @theme block of app.css. */
function themeColors(): Set<string> {
	const css = readFileSync(join(SRC, 'app.css'), 'utf8');
	return new Set([...css.matchAll(/--color-([\w-]+)\s*:/g)].map((m) => m[1]!).filter((n) => n !== '*'));
}

function missing(code: string, defined: Set<string>): string[] {
	const out: string[] = [];
	for (const m of code.matchAll(USE)) {
		const name = m[2] ? `${m[1]}-${m[2]}` : m[1]!;
		if (!defined.has(name)) out.push(m[0]);
	}
	return out;
}

describe('theme colors', () => {
	it('finds palette classes the theme does not define', () => {
		const defined = new Set(['white']);
		expect(missing('class="h-1 bg-white/25 text-black hover:bg-red-500"', defined)).toEqual(['text-black', 'bg-red-500']);
		expect(missing('class="text-xs border-2 shadow-overlay bg-accent text-white"', defined)).toEqual([]);
	});

	it('every palette color used in the app is defined in app.css', () => {
		const defined = themeColors();
		const bad: string[] = [];
		for (const f of files(SRC)) {
			if (f.endsWith('.test.ts')) continue;
			for (const cls of missing(readFileSync(f, 'utf8'), defined)) bad.push(`${relative(SRC, f)}: ${cls}`);
		}
		expect(bad).toEqual([]);
	});
});
