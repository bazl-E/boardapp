import { describe, expect, it } from 'vitest';
import { parseCover, stripCover, withCover } from '../src/cover';
import { Board, SpaceConfig } from '../src/domain';
import { defaultConfig } from '../src/config';

const FILE = '0f8fad5b-d9cb-469f-a165-70867728950e-shot.png';

describe('card cover marker', () => {
	it('parses image, colour, gradient and none markers', () => {
		expect(parseCover(`Hello\n\n<!-- boardapp:cover image ${FILE} -->`)).toEqual({ kind: 'image', id: FILE });
		expect(parseCover('<!-- boardapp:cover color teal -->')).toEqual({ kind: 'color', color: 'teal' });
		expect(parseCover('<!-- boardapp:cover color ocean -->')).toEqual({ kind: 'color', color: 'ocean' });
		expect(parseCover('<!-- boardapp:cover none -->')).toEqual({ kind: 'none' });
	});
	it('ignores missing, unknown and malformed markers', () => {
		expect(parseCover('')).toBeNull();
		expect(parseCover(null)).toBeNull();
		expect(parseCover('<!-- boardapp:cover color hotpink -->')).toBeNull();
		expect(parseCover('<!-- boardapp:cover image -->')).toBeNull();
		expect(parseCover('<!-- boardapp:cover image ../../x y -->')).toBeNull();
	});
	it('writes one marker after the description and keeps the rest of the body', () => {
		const body = 'Steps\n\n<!-- boardapp:links -->\n- [a](https://a.test)\n<!-- /boardapp:links -->';
		const a = withCover(body, { kind: 'color', color: 'blue' });
		expect(a).toBe(`${body}\n\n<!-- boardapp:cover color blue -->`);
		const b = withCover(a, { kind: 'image', id: FILE });
		expect(b.match(/boardapp:cover/g)).toHaveLength(1);
		expect(parseCover(b)).toEqual({ kind: 'image', id: FILE });
		expect(withCover(b, null)).toBe(body);
		expect(withCover('', { kind: 'none' })).toBe('<!-- boardapp:cover none -->');
		expect(stripCover('A\n\n<!-- boardapp:cover none -->\n\nB')).toBe('A\n\nB');
	});
	it('refuses an attachment id that could break out of the comment', () => {
		expect(() => withCover('x', { kind: 'image', id: 'a --> <script>' })).toThrow();
	});
});

describe('board view config', () => {
	it('accepts the view options, saved view and new lane modes, and stays optional', () => {
		const cfg = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'scrum' });
		expect(SpaceConfig.safeParse(cfg).success).toBe(true);
		const board = {
			...cfg.boards[0]!,
			swimlanes: { by: 'label' as const },
			view: { columnSize: 'flex', scroll: 'board', hide: ['labels', 'points'], filter: 'a=me', lanes: 'priority', collapsed: ['Done'] }
		};
		expect(Board.safeParse(board).success).toBe(true);
		expect(SpaceConfig.safeParse({ ...cfg, boards: [board], features: { standups: true } }).success).toBe(true);
	});
	it('rejects unknown options and hidden fields', () => {
		const b = defaultConfig({ key: 'APP', name: 'App', defaultRepo: 'R', type: 'scrum' }).boards[0]!;
		expect(Board.safeParse({ ...b, view: { columnSize: 'huge' } }).success).toBe(false);
		expect(Board.safeParse({ ...b, view: { hide: ['title'] } }).success).toBe(false);
		expect(Board.safeParse({ ...b, view: { filter: 'x'.repeat(1001) } }).success).toBe(false);
	});
});
