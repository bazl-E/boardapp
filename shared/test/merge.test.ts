import { describe, expect, it } from 'vitest';
import type { ItemRef } from '../src/domain';
import { duplicateComment, entryCounts, mergedBody, mergedMarker, mergeSteps, planMerge, retargetRels, stepKind, summaryComment, withoutRels, type MergeSource } from '../src/merge';
import { parseRelLinks, parseWebLinks } from '../src/webLinks';

const ref = (n: number): ItemRef => ({ id: `I_${n}`, key: `APP-${n}`, number: n, repoName: 'web', title: `Item ${n}`, state: 'OPEN' });
const src = (n: number, o: Partial<MergeSource> = {}): MergeSource => ({
	ref: ref(n),
	url: `https://github.com/acme/web/issues/${n}`,
	body: '',
	labels: [],
	assignees: [],
	parentId: null,
	children: [],
	blockedBy: [],
	blocking: [],
	relates: [],
	...o
});
const block = (...lines: string[]) => `<!-- boardapp:links -->\n${lines.join('\n')}\n<!-- /boardapp:links -->`;

describe('planMerge', () => {
	it('collects new labels and assignees once, leaving type labels and what the kept item has', () => {
		const p = planMerge(src(1, { labels: ['UI'], assignees: ['ann'] }), [
			src(2, { labels: ['ui', 'backend', 'type:Bug'], assignees: ['Ann', 'bob'] }),
			src(3, { labels: ['Backend', 'perf'], assignees: ['bob', 'cy'] })
		]);
		expect(p.labels).toEqual(['backend', 'perf']);
		expect(p.assignees).toEqual(['bob', 'cy']);
		expect(p.items[0]!.labels).toEqual(['backend']);
		expect(p.items[1]!.labels).toEqual(['Backend', 'perf']);
	});

	it('moves only links to items outside the merge, and notes a merged parent of the kept item', () => {
		const p = planMerge(src(1, { parentId: 'I_2' }), [
			src(2, { children: [ref(1), ref(3), ref(5)], blockedBy: [ref(6), ref(3)], blocking: [ref(7)], relates: [ref(8), ref(8), ref(1)], body: `x\n\n${block('- [Docs](https://d.example)', '<!-- boardapp:rel clones I_9 APP-9 -->', '<!-- boardapp:rel causes I_3 APP-3 -->')}` }),
			src(3)
		]);
		const e = p.items[0]!;
		expect(e.children.map((r) => r.key)).toEqual(['APP-5']);
		expect(e.blockedBy.map((r) => r.key)).toEqual(['APP-6']);
		expect(e.blocking.map((r) => r.key)).toEqual(['APP-7']);
		expect(e.relates.map((r) => r.key)).toEqual(['APP-8']);
		expect(e.rels).toEqual([{ kind: 'clones', id: 'I_9', key: 'APP-9' }]);
		expect(e.webLinks).toBe(1);
		expect(e.description).toBe(true);
		expect(p.items[1]!.description).toBe(false);
		expect(entryCounts(e)).toEqual({ children: 1, links: 5 });
		expect(p.notes).toEqual(['APP-2 stays the parent of APP-1 (an item cannot be its own sub-item).']);
	});
});

describe('mergedBody', () => {
	it('appends each description under a heading with its key, before one merged links block', () => {
		const keep = src(1, { body: `Keep\n\n${block('**Web links**', '- [A](https://a.example)', '<!-- boardapp:rel causes I_9 APP-9 -->')}` });
		const two = src(2, { body: `Two\n\n${block('**Web links**', '- [A](https://a.example)', '- [B](https://b.example)', '<!-- boardapp:rel clones I_8 APP-8 -->', '<!-- boardapp:rel causes I_1 APP-1 -->')}` });
		const three = src(3, { body: '' });
		const body = mergedBody(keep, [two, three]);
		expect(body.startsWith(`Keep\n\n${mergedMarker('I_2')}\n### Merged from APP-2: Item 2\n\nTwo\n\n${mergedMarker('I_3')}\n### Merged from APP-3: Item 3\n\n_No description._`)).toBe(true);
		expect(parseWebLinks(body).map((l) => l.url)).toEqual(['https://a.example', 'https://b.example']);
		// The link to the kept item itself is dropped.
		expect(parseRelLinks(body)).toEqual([
			{ kind: 'causes', id: 'I_9', key: 'APP-9' },
			{ kind: 'clones', id: 'I_8', key: 'APP-8' }
		]);
		// A repeated step adds nothing twice.
		expect(mergedBody({ ...keep, body }, [two, three])).toBe(body);
	});
});

describe('link moves and comments', () => {
	it('retargets the other side of a clones link and drops the merged item own markers', () => {
		const other = `Text\n\n${block('<!-- boardapp:rel is cloned by I_2 APP-2 -->', '<!-- boardapp:rel is cloned by I_1 APP-1 -->')}`;
		expect(parseRelLinks(retargetRels(other, 'I_2', { id: 'I_1', key: 'APP-1' }))).toEqual([{ kind: 'is cloned by', id: 'I_1', key: 'APP-1' }]);
		expect(retargetRels('plain', 'I_2', { id: 'I_1', key: 'APP-1' })).toBe('plain');
		expect(withoutRels(`Two\n\n${block('<!-- boardapp:rel clones I_8 APP-8 -->')}`)).toBe('Two');
		expect(withoutRels('plain')).toBe('plain');
	});

	it('words the comments and numbers the steps', () => {
		expect(duplicateComment({ key: 'APP-1' }, 'https://x/1')).toMatch(/^Closed as a duplicate of APP-1 \(https:\/\/x\/1\)\./);
		expect(summaryComment([{ key: 'APP-2', url: 'u2', title: 'Two\nlines' }])).toMatch(/^Merged 1 item into this one:\n\n- APP-2 \(u2\): Two lines\n/);
		expect(mergeSteps(2)).toBe(4);
		expect([0, 1, 2, 3].map((s) => stepKind(s, 2))).toEqual([{ kind: 'keep' }, { kind: 'item', index: 0 }, { kind: 'item', index: 1 }, { kind: 'summary' }]);
	});
});
