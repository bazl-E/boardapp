import { describe, expect, it } from 'vitest';
import { copyBody, ALL_PARTS } from '../src/lib/item/copyItem';
import { commentAnchor, commentUrl } from '../src/lib/share/links';
import { parseRelLinks, parseWebLinks, reverseKind, stripWebLinks, withRel, withWebLinks } from '../src/lib/item/webLinks';

const web = [{ title: 'Spec', url: 'https://example.com/spec' }];

describe('link to a single comment', () => {
	it('builds /browse/KEY#comment-<id> and accepts only comment anchors', () => {
		expect(commentUrl('APP-7', 'IC_kwDOab12', 'https://board.example/')).toBe('https://board.example/browse/APP-7#comment-IC_kwDOab12');
		expect(commentAnchor('#comment-IC_kwDOab12')).toBe('#comment-IC_kwDOab12');
		expect(commentAnchor('#comment-')).toBe('');
		expect(commentAnchor('#comment-<script>')).toBe('');
		expect(commentAnchor('#top')).toBe('');
		expect(commentAnchor(null)).toBe('');
	});
});

describe('clones and causes links in the body', () => {
	it('adds, dedupes and removes marker lines, keeping the description and web links', () => {
		const start = withWebLinks('Some text', web);
		let b = withRel(start, { kind: 'clones', id: 'I_3', key: 'APP-3' }, 'add');
		b = withRel(b, { kind: 'causes', id: 'I_9', key: 'APP-9' }, 'add');
		b = withRel(b, { kind: 'clones', id: 'I_3', key: 'APP-3' }, 'add');
		expect(parseRelLinks(b)).toEqual([
			{ kind: 'clones', id: 'I_3', key: 'APP-3' },
			{ kind: 'causes', id: 'I_9', key: 'APP-9' }
		]);
		expect(parseWebLinks(b)).toEqual(web);
		expect(stripWebLinks(b)).toBe('Some text');
		expect(b).toContain('<!-- boardapp:rel causes I_9 APP-9 -->');
		b = withRel(b, { kind: 'clones', id: 'I_3', key: 'APP-3' }, 'remove');
		expect(parseRelLinks(b).map((r) => r.kind)).toEqual(['causes']);
		b = withRel(withWebLinks(b, []), { kind: 'causes', id: 'I_9', key: 'APP-9' }, 'remove');
		expect(b).toBe('Some text');
	});

	it('a block with only item links has no web links heading; editing web links keeps them', () => {
		const b = withRel('', { kind: 'is caused by', id: 'I_1', key: 'APP-1' }, 'add');
		expect(b).not.toContain('**Web links**');
		const after = withWebLinks(b, web);
		expect(parseRelLinks(after)).toEqual([{ kind: 'is caused by', id: 'I_1', key: 'APP-1' }]);
		// A saved description (the editor shows it without the block) keeps the links when they are passed along.
		expect(parseRelLinks(withWebLinks('New text', web, parseRelLinks(after)))).toHaveLength(1);
	});

	it('reverse kinds pair up', () => {
		expect(reverseKind('clones')).toBe('is cloned by');
		expect(reverseKind('is cloned by')).toBe('clones');
		expect(reverseKind('causes')).toBe('is caused by');
		expect(reverseKind('is caused by')).toBe('causes');
	});

	it('a copy does not take the source item links along', () => {
		const body = withRel(withWebLinks('Text', web), { kind: 'causes', id: 'I_9', key: 'APP-9' }, 'add');
		const src = { id: 'I_1', repo: 'R', type: 'Task', priorityId: null, points: null, dueDate: null, sprintId: null, assignees: [], labels: [], parentId: null, body } as never;
		const out = copyBody(src, 'Copy', ALL_PARTS, 'req');
		expect(parseRelLinks(out.body)).toEqual([]);
		expect(parseWebLinks(out.body)).toEqual(web);
	});
});
