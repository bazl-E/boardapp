// Wave 5 batch B (item view): history formatting, activity order, replies, starters and mentions, export,
// clone options, move mapping, panel width, duplicates links.
import { describe, expect, it } from 'vitest';
import type { ItemDetail } from '@boardapp/shared';
import { eventRow, historyRows, labelField, loadOrder, rowText, shown, sortByTime } from '../src/lib/item/history';
import { excerpt, mentionSuggestions, replyBody, replyStart, replyTarget, replyText, STARTERS, threads, withMention } from '../src/lib/item/replies';
import { csvCell, exportFields, itemCsv, itemJson, itemMarkdown } from '../src/lib/item/itemExport';
import { cloneDefaults, cloneLinks, cloneParts, copiedComment, copyBody } from '../src/lib/item/copyItem';
import { mapStatus, mapType, moveOp } from '../src/lib/item/moveSpace';
import { clampWidth, keyResize, loadWidth, PANEL_MIN } from '../src/lib/item/panelWidth';
import { parseRelLinks, reverseKind, withRel } from '../src/lib/item/webLinks';

const u = (login: string) => ({ login, avatarUrl: null });

describe('history rows (row 90)', () => {
	it('merges status changes and other events oldest first, with names for status options', () => {
		const rows = historyRows(
			{
				timeline: [{ at: '2026-12-03T00:00:00Z', actor: u('ann'), from: 'st_todo', to: 'st_prog' }],
				events: [
					{ kind: 'assigned', at: '2026-12-02T00:00:00Z', actor: u('ann'), from: null, to: 'bob' },
					{ kind: 'labeled', at: '2026-12-04T00:00:00Z', actor: u('bob'), from: null, to: 'ux' }
				]
			},
			(v) => ({ st_todo: 'To Do', st_prog: 'In Progress' })[v ?? ''] ?? String(v)
		);
		expect(rows.map((r) => [r.field, r.from, r.to])).toEqual([
			['Assignee', null, 'bob'],
			['Status', 'To Do', 'In Progress'],
			['Labels', null, 'ux']
		]);
		expect(rowText(rows[0]!)).toBe('ann changed Assignee from None to bob');
	});

	it('names the field a label stands for and formats closes and reopens', () => {
		expect(labelField('type:bug')).toEqual({ field: 'Work type', value: 'bug' });
		expect(labelField('component:API')).toEqual({ field: 'Components', value: 'API' });
		expect(labelField('flagged')).toEqual({ field: 'Flag', value: 'Flagged' });
		expect(labelField('affects:v1')).toEqual({ field: 'Affects versions', value: 'v1' });
		expect(eventRow({ kind: 'unlabeled', at: 't', actor: null, from: 'component:API', to: null })).toMatchObject({ field: 'Components', from: 'API', to: null });
		expect(eventRow({ kind: 'closed', at: 't', actor: null, from: null, to: 'NOT_PLANNED' })).toMatchObject({ field: 'Resolution', to: "Won't do" });
		expect(eventRow({ kind: 'reopened', at: 't', actor: null, from: null, to: null })).toMatchObject({ field: 'Resolution', from: 'Resolved', to: null });
		expect(eventRow({ kind: 'renamed', at: 't', actor: null, from: 'A', to: 'B' })).toMatchObject({ field: 'Summary' });
		expect(eventRow({ kind: 'parentAdded', at: 't', actor: null, from: null, to: 'APP-1' })).toMatchObject({ field: 'Parent', to: 'APP-1' });
		expect(eventRow({ kind: 'milestoned', at: 't', actor: null, from: null, to: 'v2' })).toMatchObject({ field: 'Fix versions' });
		expect(shown(null)).toBe('None');
	});

	it('older servers without events still give the status rows', () => {
		expect(historyRows({ timeline: [] }, String)).toEqual([]);
	});
});

describe('activity order (row 89)', () => {
	it('sorts newest or oldest first, stable on equal times', () => {
		const list = [
			{ at: '2026-12-02', n: 1 },
			{ at: '2026-12-01', n: 2 },
			{ at: '2026-12-02', n: 3 }
		];
		expect(sortByTime(list, 'oldest').map((x) => x.n)).toEqual([2, 1, 3]);
		expect(sortByTime(list, 'newest').map((x) => x.n)).toEqual([1, 3, 2]);
	});
	it('reads the stored choice, newest by default', () => {
		expect(loadOrder('oldest')).toBe('oldest');
		expect(loadOrder(null)).toBe('newest');
		expect(loadOrder('junk')).toBe('newest');
	});
});

describe('replies (row 92)', () => {
	const parent = { id: 'C_1', body: 'We should **refresh** the token [before](https://x.y) it expires, and also log the redirect chain so we can see loops in production.', author: { login: 'sam' } };

	it('quotes a short part of the parent and names it in a hidden marker', () => {
		const body = replyBody(parent, `${replyStart(parent, 'ann')}Agreed.`);
		expect(body.startsWith('<!-- boardapp:reply C_1 -->\n> We should refresh the token before it expires')).toBe(true);
		expect(body).toContain('…\n\n@sam Agreed.');
		expect(replyTarget(body)).toBe('C_1');
		expect(replyText(body)).toBe('@sam Agreed.');
		expect(replyTarget('plain')).toBeNull();
		expect(replyText('plain')).toBe('plain');
	});

	it('does not mention yourself or a deleted account', () => {
		expect(replyStart(parent, 'sam')).toBe('');
		expect(replyStart({ author: null }, 'ann')).toBe('');
	});

	it('an excerpt drops markdown marks, quotes of earlier replies and code blocks', () => {
		expect(excerpt(replyBody({ id: 'C_0', body: 'old text' }, 'New `code` here\n```\nblock\n```'))).toBe('New code here');
		expect(excerpt('short')).toBe('short');
		expect(excerpt('a'.repeat(300)).length).toBeLessThanOrEqual(101);
	});

	it('groups replies under their root comment, oldest first inside a thread', () => {
		const c = (id: string, at: string, body = 'x') => ({ id, createdAt: at, body });
		const list = [c('A', '1'), c('B', '2'), c('R1', '3', replyBody({ id: 'A', body: 'x' }, 'r1')), c('R2', '4', replyBody({ id: 'R1', body: 'x' }, 'r2')), c('O', '5', replyBody({ id: 'gone', body: 'x' }, 'o'))];
		const newest = threads(list, 'newest');
		expect(newest.map((t) => [t.comment.id, t.replies.map((r) => r.id)])).toEqual([
			['O', []],
			['B', []],
			['A', ['R1', 'R2']]
		]);
		expect(threads(list, 'oldest').map((t) => t.comment.id)).toEqual(['A', 'B', 'O']);
	});
});

describe('starters and suggested mentions (rows 93, 94)', () => {
	it('offers short starters', () => {
		expect(STARTERS.length).toBeGreaterThanOrEqual(3);
	});
	it('suggests the assignee and the reporter, not yourself or someone already mentioned', () => {
		const item = { assignees: [u('bob'), u('cat')], author: u('ann') };
		expect(mentionSuggestions(item, 'zed', '')).toEqual(['bob', 'ann']);
		expect(mentionSuggestions(item, 'bob', '')).toEqual(['ann']);
		expect(mentionSuggestions(item, 'zed', 'hi @bob')).toEqual(['ann']);
		expect(mentionSuggestions(item, 'zed', 'hi @bobby')).toEqual(['bob', 'ann']);
		expect(mentionSuggestions({ assignees: [], author: null }, 'zed', '')).toEqual([]);
		expect(withMention('  hello', 'bob')).toBe('@bob hello');
	});
});

describe('export (row 66)', () => {
	const d = {
		key: 'APP-7',
		title: 'Token | expiry',
		type: 'Bug',
		statusId: 'st_todo',
		priorityId: 'pr_high',
		sprintId: null,
		points: 3,
		dueDate: '2026-12-31',
		assignees: [u('ann')],
		labels: [{ name: 'backend', color: 'ededed' }],
		milestone: 'v1',
		parent: null,
		author: u('bob'),
		createdAt: '2026-12-01T00:00:00Z',
		updatedAt: '2026-12-02T00:00:00Z',
		url: 'https://github.com/acme/app/issues/7',
		body: 'Steps here\n\n<!-- boardapp:links -->\n<!-- boardapp:rel clones I_1 APP-1 -->\n<!-- /boardapp:links -->',
		children: [{ id: 'I_8', key: 'APP-8', number: 8, repoName: 'acme/app', title: 'Child', state: 'CLOSED' as const }],
		state: 'OPEN' as const
	} as unknown as ItemDetail;
	const names = { status: (v: string | null) => (v ? 'To Do' : ''), priority: (v: string | null) => (v ? 'High' : ''), sprint: () => '' };

	it('Markdown has a field table, the description without the hidden block, and the children', () => {
		const md = itemMarkdown(d, names);
		expect(md.startsWith('# APP-7: Token | expiry\n')).toBe(true);
		expect(md).toContain('| Status | To Do |');
		expect(md).toContain('| Sprint | - |');
		expect(md).toContain('Steps here');
		expect(md).not.toContain('boardapp:rel');
		expect(md).toContain('- APP-8 Child (done)');
	});

	it('CSV has a header and one row; formulas are defused', () => {
		const csv = itemCsv(d, names);
		const [head, row] = csv.split('\r\n');
		expect(head!.split(',')[0]).toBe('Key');
		expect(row!.startsWith('APP-7,Token | expiry,Bug,To Do,High,ann,bob,backend,,3,2026-12-31')).toBe(true);
		expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
		expect(csvCell('a,b')).toBe('"a,b"');
	});

	it('JSON names the fields and keeps the description', () => {
		const j = JSON.parse(itemJson(d, names));
		expect(j).toMatchObject({ Key: 'APP-7', Status: 'To Do', Description: 'Steps here', Children: ['APP-8'] });
		expect(exportFields(d, names).map(([k]) => k)).toContain('Fix versions');
	});
});

describe('clone options (row 190)', () => {
	it('defaults: copy title, sprint kept, extras off; sprint off puts the copy in the backlog', () => {
		const o = cloneDefaults('Thing');
		expect(o).toEqual({ title: 'Thing (copy)', attachments: false, children: false, links: false, comments: false, sprint: true });
		expect(cloneParts(o).sprint).toBe('same');
		expect(cloneParts({ sprint: false }).sprint).toBeNull();
		const src = { repo: 'R', type: 'Task', title: 'T', body: '', priorityId: null, points: null, dueDate: null, sprintId: 'it_1', assignees: [], labels: [], parentId: null } as never;
		expect(copyBody(src, 'T', cloneParts({ sprint: false }), 'r').fields).toEqual([]);
		expect(copyBody(src, 'T', cloneParts({ sprint: true }), 'r').fields).toEqual([{ field: 'sprint', value: 'it_1' }]);
	});

	it('copied comments credit the author and do not notify anyone again', () => {
		const out = copiedComment({ author: { login: 'sam' }, createdAt: '2026-12-01T10:00:00Z', body: '<!-- boardapp:reply C_1 -->\n> q\n\nPing @ann and `@code`, mail a@b.c' }, 'APP-7');
		expect(out.startsWith('_Copied from APP-7: comment by sam on 2026-12-01_\n\n> q')).toBe(true);
		expect(out).toContain('Ping @<!-- -->ann');
		expect(out).toContain('`@code`');
		expect(out).toContain('a@b.c');
		expect(out).not.toContain('boardapp:reply');
	});

	it('links: blocking both ways and marker links, without the clone links of the source', () => {
		const l = cloneLinks({ blockedBy: [{ id: 'I_1' }], blocking: [{ id: 'I_2' }] }, [
			{ kind: 'clones', id: 'I_3', key: 'APP-3' },
			{ kind: 'causes', id: 'I_4', key: 'APP-4' }
		]);
		expect(l).toEqual({ blockedBy: ['I_1'], blocking: ['I_2'], rels: [{ kind: 'causes', id: 'I_4', key: 'APP-4' }] });
	});
});

describe('move to another space (row 191)', () => {
	const target = [
		{ id: 't1', name: 'Backlog', category: 'todo' as const },
		{ id: 't2', name: 'Doing', category: 'inprogress' as const },
		{ id: 't3', name: 'In Review', category: 'inprogress' as const }
	];
	it('maps the status by name, then by category, then to the first column', () => {
		expect(mapStatus({ name: 'in review', category: 'inprogress' }, target, 't1')).toBe('t3');
		expect(mapStatus({ name: 'In Progress', category: 'inprogress' }, target, 't1')).toBe('t2');
		expect(mapStatus({ name: 'Shipped', category: 'done' }, target, 't1')).toBe('t1');
		expect(mapStatus(undefined, target, null)).toBe('t1');
	});
	it('keeps the work type when the target has it, else one of the same level', () => {
		const types = [
			{ name: 'Epic', level: 1 },
			{ name: 'Task', level: 0 }
		];
		const lv = (t: string) => ({ Story: 0, Initiative: 2 })[t];
		expect(mapType('epic', types, lv)).toBe('Epic');
		expect(mapType('Story', types, lv)).toBe('Task');
		expect(mapType('Initiative', types, lv)).toBe('Epic');
		expect(mapType(null, types, lv)).toBeNull();
	});
	it('the op sends the type only when it changes', () => {
		expect(moveOp('I_1', 'sp', 'R', 't2', 'Task', 'Task')).toEqual({ op: 'transfer', itemId: 'I_1', toSid: 'sp', repoId: 'R', statusId: 't2' });
		expect(moveOp('I_1', 'sp', 'R', null, 'Task', 'Story')).toEqual({ op: 'transfer', itemId: 'I_1', toSid: 'sp', repoId: 'R', type: 'Task' });
	});
});

describe('panel width (row 55)', () => {
	it('clamps to the minimum and a share of the window', () => {
		expect(clampWidth(100, 1400)).toBe(PANEL_MIN);
		expect(clampWidth(5000, 1400)).toBe(1190);
		expect(clampWidth(600, 1400)).toBe(600);
		expect(clampWidth(NaN, 1400)).toBe(560);
		expect(clampWidth(500, 300)).toBe(PANEL_MIN);
	});
	it('reads stored widths and resizes by keyboard', () => {
		expect(loadWidth('640')).toBe(640);
		expect(loadWidth('x')).toBeNull();
		expect(loadWidth(null)).toBeNull();
		expect(keyResize('ArrowLeft', false, 600, 1400)).toBe(616);
		expect(keyResize('ArrowRight', true, 600, 1400)).toBe(536);
		expect(keyResize('Home', false, 600, 1400)).toBe(PANEL_MIN);
		expect(keyResize('End', false, 600, 1400)).toBe(1190);
		expect(keyResize('a', false, 600, 1400)).toBeNull();
	});
});

describe('duplicates links (row 70)', () => {
	it('records duplicates both ways as markers', () => {
		expect(reverseKind('duplicates')).toBe('is duplicated by');
		expect(reverseKind('is duplicated by')).toBe('duplicates');
		const body = withRel('Desc', { kind: 'duplicates', id: 'I_2', key: 'APP-2' }, 'add');
		expect(body).toContain('<!-- boardapp:rel duplicates I_2 APP-2 -->');
		expect(parseRelLinks(body)).toEqual([{ kind: 'duplicates', id: 'I_2', key: 'APP-2' }]);
		expect(withRel(body, { kind: 'duplicates', id: 'I_2', key: 'APP-2' }, 'remove')).toBe('Desc');
	});
});
