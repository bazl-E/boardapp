/**
 * Real-GitHub smoke test (dev only). Each step calls the real Worker API from the browser, so the
 * signed-in session cookie is used; the Worker talks to GitHub with the user's own token.
 * Nothing here ever reads or shows a token.
 */
import { ApiRequestError, createApiClient } from '@boardapp/shared/api';
import type { Item, ItemDetail, Me, Repo, SpaceDetail, StatusOption, WorkType } from '@boardapp/shared/domain';

export const SANDBOX = 'bazl-E/boardapp-sandbox';

/** Always the real API (never the mock), cookies included. */
export const realApi = createApiClient((input, init) => fetch(input, { ...init, credentials: 'include' }), { base: '/api' });

export type Kind = 'epic' | 'story' | 'task' | 'bug' | 'subtask';

export interface SmokeState {
	template: 'scrum' | 'kanban';
	me?: Me;
	repo?: Repo;
	sid?: string;
	projectUrl?: string;
	spaceLog?: string;
	space?: SpaceDetail;
	workTypes?: WorkType[];
	items: Partial<Record<Kind, Item>>;
	sprintId?: string;
	commentId?: string;
	staleRev?: number;
}

export interface StepCtx {
	s: SmokeState;
	/** Record a sub-call (shown in the route column). */
	call: (route: string) => void;
	/** A line for the step's detail column. */
	note: (msg: string) => void;
}

export interface Step {
	n: number;
	title: string;
	route: string;
	run: (ctx: StepCtx) => Promise<void>;
	/** Not part of "Run all" (cleanup). */
	manual?: boolean;
}

class Check extends Error {}
function expect(cond: unknown, msg: string): asserts cond {
	if (!cond) throw new Check(msg);
}

function need<T>(v: T | undefined | null, what: string): T {
	if (v === undefined || v === null) throw new Check(`${what} is missing: run the earlier steps first`);
	return v;
}

const today = () => new Date().toISOString().slice(0, 10);
function addDays(d: string, n: number): string {
	const x = new Date(d + 'T00:00:00Z');
	x.setUTCDate(x.getUTCDate() + n);
	return x.toISOString().slice(0, 10);
}

function statusBy(space: SpaceDetail, pred: (o: StatusOption) => boolean, what: string): StatusOption {
	return need(space.statuses.find(pred), `Status ${what}`);
}
const byName = (name: string) => (o: StatusOption) => o.name.toLowerCase() === name.toLowerCase();

async function refreshSpace(ctx: StepCtx): Promise<SpaceDetail> {
	const sid = need(ctx.s.sid, 'Space');
	ctx.call('GET /spaces/:sid');
	ctx.s.space = await realApi('GET /spaces/:sid', { params: { sid } });
	return ctx.s.space;
}

async function listItems(ctx: StepCtx): Promise<Item[]> {
	const sid = need(ctx.s.sid, 'Space');
	const all: Item[] = [];
	let cursor: string | undefined;
	do {
		ctx.call('GET /spaces/:sid/items');
		const page = await realApi('GET /spaces/:sid/items', { params: { sid }, query: { cursor } });
		all.push(...page.items);
		cursor = page.cursor ?? undefined;
	} while (cursor);
	return all;
}

async function setStatus(ctx: StepCtx, item: Item, st: StatusOption): Promise<Item> {
	ctx.call('PATCH /items/:iid/fields');
	return realApi('PATCH /items/:iid/fields', { params: { iid: item.id }, body: { sid: need(ctx.s.sid, 'Space'), field: 'status', value: st.id } });
}

function typeName(ctx: StepCtx, kind: Kind): string {
	const types = need(ctx.s.workTypes, 'Work types');
	const t =
		kind === 'subtask'
			? (types.find((x) => /sub-?task/i.test(x.name)) ?? types.find((x) => x.level === -1))
			: types.find((x) => x.name.toLowerCase() === kind);
	return need(t, `Work type "${kind}"`).name;
}

export const STEPS: Step[] = [
	{
		n: 1,
		title: 'Signed-in user',
		route: 'GET /me',
		async run(ctx) {
			ctx.s.me = await realApi('GET /me');
			ctx.note(`${ctx.s.me.user.login}; scopes: ${ctx.s.me.scopes.join(' ') || '(none reported)'}`);
			expect(ctx.s.me.user.login, 'no login');
		}
	},
	{
		n: 2,
		title: 'Find the sandbox repo',
		route: 'GET /repos?q=boardapp-sandbox',
		async run(ctx) {
			const { repos } = await realApi('GET /repos', { query: { q: 'boardapp-sandbox' } });
			ctx.s.repo = repos.find((r) => r.fullName.toLowerCase() === SANDBOX.toLowerCase());
			expect(ctx.s.repo, `${SANDBOX} not in the list (${repos.map((r) => r.fullName).join(', ') || 'empty'}); you need push access`);
			ctx.note(`${ctx.s.repo.fullName} (${ctx.s.repo.viewerPermission})`);
		}
	},
	{
		n: 3,
		title: 'Create a space',
		route: 'POST /spaces',
		async run(ctx) {
			const repo = need(ctx.s.repo, 'Sandbox repo');
			const time = new Date().toTimeString().slice(0, 8);
			const res = await realApi('POST /spaces', {
				body: { name: `Smoke ${time}`, key: 'SMK', owner: repo.owner, repoIds: [repo.id], template: ctx.s.template, ...(ctx.s.sid ? { spaceId: ctx.s.sid } : {}) }
			});
			ctx.s.sid = res.spaceId;
			ctx.s.spaceLog = res.steps.map((x) => `${x.step}: ${x.status}${x.detail ? ` (${x.detail})` : ''}`).join('\n');
			ctx.note(ctx.s.spaceLog);
			expect(res.space, 'space is null: a step failed (run again to resume with the same spaceId)');
			ctx.s.projectUrl = res.space.url;
		}
	},
	{
		n: 4,
		title: 'Read the space',
		route: 'GET /spaces/:sid',
		async run(ctx) {
			const sp = await refreshSpace(ctx);
			ctx.s.projectUrl = sp.url ?? ctx.s.projectUrl;
			ctx.note(`statuses: ${sp.statuses.map((o) => `${o.name} (${o.category})`).join(', ')}; priorities: ${sp.priorities.length}; sprints: ${sp.sprints.length}; permission: ${sp.viewerPermission}; rev ${sp.config.rev}`);
			expect(sp.statuses.length >= 3, 'fewer than 3 statuses');
			expect(sp.priorities.length > 0, 'no priorities');
			expect(Object.values(sp.config.fields).every(Boolean), 'a field id is missing in the config');
		}
	},
	{
		n: 5,
		title: 'Add status "QA Review" (in progress)',
		route: 'PUT /spaces/:sid/statuses',
		async run(ctx) {
			const sp = ctx.s.space ?? (await refreshSpace(ctx));
			if (sp.statuses.some(byName('QA Review'))) {
				ctx.note('already there');
				return;
			}
			const options = sp.statuses.map((o) => ({ ...o }));
			const doneAt = options.findIndex((o) => o.category === 'done');
			options.splice(doneAt < 0 ? options.length : doneAt, 0, { name: 'QA Review', color: 'YELLOW', description: '', category: 'inprogress' } as StatusOption);
			const res = await realApi('PUT /spaces/:sid/statuses', { params: { sid: need(ctx.s.sid, 'Space') }, body: { options, moves: {} } });
			const qa = res.statuses.find(byName('QA Review'));
			expect(qa, 'QA Review not in the response');
			expect(qa.category === 'inprogress', `QA Review category is ${qa.category}`);
			const kept = sp.statuses.every((o) => res.statuses.some((x) => x.id === o.id));
			expect(kept, 'an existing status id changed (values would be lost)');
			ctx.note(`ids kept; QA Review = ${qa.id}`);
			await refreshSpace(ctx);
		}
	},
	{
		n: 6,
		title: 'Create label "smoke-label"',
		route: 'PUT /spaces/:sid/labels',
		async run(ctx) {
			const res = await realApi('PUT /spaces/:sid/labels', {
				params: { sid: need(ctx.s.sid, 'Space') },
				body: { ops: [{ op: 'create', name: 'smoke-label', color: 'fbca04', description: 'Created by the boardapp smoke test' }] }
			});
			expect(res.labels.some((l) => l.name === 'smoke-label'), 'label not listed after create');
		}
	},
	{
		n: 7,
		title: 'Work types',
		route: 'GET /spaces/:sid/work-types',
		async run(ctx) {
			const res = await realApi('GET /spaces/:sid/work-types', { params: { sid: need(ctx.s.sid, 'Space') } });
			ctx.s.workTypes = res.workTypes;
			ctx.note(`mode ${res.mode}: ${res.workTypes.map((t) => `${t.name} (${t.level})`).join(', ')}`);
			for (const k of ['epic', 'story', 'task', 'bug', 'subtask'] as Kind[]) typeName(ctx, k);
		}
	},
	{
		n: 8,
		title: 'Members',
		route: 'GET /spaces/:sid/members',
		async run(ctx) {
			const res = await realApi('GET /spaces/:sid/members', { params: { sid: need(ctx.s.sid, 'Space') } });
			const me = need(ctx.s.me, 'Me').user.login;
			ctx.note(res.users.map((u) => u.login).join(', '));
			expect(res.users.some((u) => u.login === me), `${me} is not assignable`);
		}
	},
	{
		n: 9,
		title: 'Create epic, story (child of epic), task, bug, subtask (child of story)',
		route: 'POST /spaces/:sid/items x5',
		async run(ctx) {
			const sid = need(ctx.s.sid, 'Space');
			const sp = ctx.s.space ?? (await refreshSpace(ctx));
			const repo = need(ctx.s.repo, 'Sandbox repo');
			const me = need(ctx.s.me, 'Me').user.login;
			const todo = statusBy(sp, (o) => o.category === 'todo', 'to do');
			const prio = sp.priorities[1] ?? sp.priorities[0]!;
			const plan: [Kind, Kind | null, number][] = [
				['epic', null, 8],
				['story', 'epic', 5],
				['task', null, 3],
				['bug', null, 2],
				['subtask', 'story', 1]
			];
			for (const [kind, parent, points] of plan) {
				if (ctx.s.items[kind]) continue;
				ctx.call('POST /spaces/:sid/items');
				ctx.s.items[kind] = await realApi('POST /spaces/:sid/items', {
					params: { sid },
					body: {
						repo: repo.id,
						type: typeName(ctx, kind),
						title: `Smoke ${kind} ${new Date().toTimeString().slice(0, 8)}`,
						body: `Created by the boardapp smoke test (${kind}).`,
						fields: [
							{ field: 'status', value: todo.id },
							{ field: 'priority', value: prio.id },
							{ field: 'points', value: points }
						],
						assignees: [me],
						labels: ['smoke-label'],
						parentId: parent ? need(ctx.s.items[parent], parent).id : null,
						clientRequestId: crypto.randomUUID()
					}
				});
			}
			ctx.note(Object.entries(ctx.s.items).map(([k, it]) => `${k} ${it!.key}`).join(', '));
		}
	},
	{
		n: 10,
		title: 'List items and check the 5 and their fields',
		route: 'GET /spaces/:sid/items',
		async run(ctx) {
			const sp = ctx.s.space ?? (await refreshSpace(ctx));
			const list = await listItems(ctx);
			const me = need(ctx.s.me, 'Me').user.login;
			const problems: string[] = [];
			for (const kind of ['epic', 'story', 'task', 'bug', 'subtask'] as Kind[]) {
				const want = need(ctx.s.items[kind], kind);
				const got = list.find((i) => i.id === want.id);
				if (!got) {
					problems.push(`${kind} missing`);
					continue;
				}
				if (got.type !== typeName(ctx, kind)) problems.push(`${kind} type ${got.type}`);
				if (!got.priorityId || !sp.priorities.some((p) => p.id === got.priorityId)) problems.push(`${kind} priority ${got.priorityId}`);
				if (got.points === null) problems.push(`${kind} points empty`);
				if (!got.labels.some((l) => l.name === 'smoke-label')) problems.push(`${kind} label missing`);
				if (!got.assignees.some((a) => a.login === me)) problems.push(`${kind} not assigned to ${me}`);
				if (got.statusId === null) problems.push(`${kind} status empty`);
			}
			const story = list.find((i) => i.id === ctx.s.items.story?.id);
			const sub = list.find((i) => i.id === ctx.s.items.subtask?.id);
			if (story && story.parentId !== ctx.s.items.epic?.id) problems.push('story parent is not the epic');
			if (sub && sub.parentId !== ctx.s.items.story?.id) problems.push('subtask parent is not the story');
			ctx.note(`${list.length} items in the space`);
			expect(!problems.length, problems.join('; '));
		}
	},
	{
		n: 11,
		title: 'Move the task To Do > In Progress > QA Review > Done (closes) > In Progress (reopens)',
		route: 'PATCH /items/:iid/fields x5',
		async run(ctx) {
			const sp = await refreshSpace(ctx);
			let task = need(ctx.s.items.task, 'Task');
			const path: [StatusOption, 'OPEN' | 'CLOSED'][] = [
				[statusBy(sp, (o) => o.category === 'todo', 'to do'), 'OPEN'],
				[statusBy(sp, byName('In Progress'), 'In Progress'), 'OPEN'],
				[statusBy(sp, byName('QA Review'), 'QA Review (step 5)'), 'OPEN'],
				[statusBy(sp, (o) => o.category === 'done', 'done'), 'CLOSED'],
				[statusBy(sp, byName('In Progress'), 'In Progress'), 'OPEN']
			];
			const seen: string[] = [];
			for (const [st, state] of path) {
				task = await setStatus(ctx, task, st);
				seen.push(`${st.name}: ${task.state}`);
				expect(task.statusId === st.id, `after "${st.name}" the status is ${task.statusId}`);
				expect(task.state === state, `after "${st.name}" the issue is ${task.state}, expected ${state}`);
			}
			ctx.s.items.task = task;
			ctx.note(seen.join(' > '));
		}
	},
	{
		n: 12,
		title: 'Rank the bug above the task',
		route: 'POST /items/:iid/rank',
		async run(ctx) {
			const sid = need(ctx.s.sid, 'Space');
			const bug = need(ctx.s.items.bug, 'Bug');
			const task = need(ctx.s.items.task, 'Task');
			const before = await listItems(ctx);
			const ti = before.findIndex((i) => i.id === task.id);
			const afterItemId = ti > 0 ? before[ti - 1]!.id : null;
			ctx.call('POST /items/:iid/rank');
			await realApi('POST /items/:iid/rank', { params: { iid: bug.id }, body: { sid, afterItemId: afterItemId === bug.id ? (before[ti - 2]?.id ?? null) : afterItemId } });
			const after = await listItems(ctx);
			const b = after.findIndex((i) => i.id === bug.id);
			const t = after.findIndex((i) => i.id === task.id);
			ctx.note(`positions: bug ${b}, task ${t}`);
			expect(b >= 0 && t >= 0 && b < t, 'the bug is not above the task');
		}
	},
	{
		n: 13,
		title: 'Bug blocked by task: add, check, remove',
		route: 'POST, DELETE /items/:iid/blocked-by',
		async run(ctx) {
			const sid = need(ctx.s.sid, 'Space');
			const bug = need(ctx.s.items.bug, 'Bug');
			const task = need(ctx.s.items.task, 'Task');
			ctx.call('POST /items/:iid/blocked-by');
			await realApi('POST /items/:iid/blocked-by', { params: { iid: bug.id }, body: { sid, issueId: task.id } });
			ctx.call('GET /items/:iid');
			let d: ItemDetail = await realApi('GET /items/:iid', { params: { iid: bug.id }, query: { sid } });
			expect(d.blockedBy.some((r) => r.id === task.id), 'task not in the bug\'s blockedBy');
			ctx.call('DELETE /items/:iid/blocked-by');
			await realApi('DELETE /items/:iid/blocked-by', { params: { iid: bug.id }, body: { sid, issueId: task.id } });
			ctx.call('GET /items/:iid');
			d = await realApi('GET /items/:iid', { params: { iid: bug.id }, query: { sid } });
			expect(!d.blockedBy.some((r) => r.id === task.id), 'task still in blockedBy after remove');
		}
	},
	{
		n: 14,
		title: 'Comment: add, edit, list, delete',
		route: 'POST/GET /items/:iid/comments, PATCH/DELETE /comments/:cid',
		async run(ctx) {
			const sid = need(ctx.s.sid, 'Space');
			const story = need(ctx.s.items.story, 'Story');
			ctx.call('POST /items/:iid/comments');
			const c = await realApi('POST /items/:iid/comments', { params: { iid: story.id }, body: { sid, body: 'Smoke comment' } });
			ctx.s.commentId = c.id;
			ctx.call('PATCH /comments/:cid');
			const e = await realApi('PATCH /comments/:cid', { params: { cid: c.id }, body: { body: 'Smoke comment (edited)' } });
			expect(e.body === 'Smoke comment (edited)', `edited body is "${e.body}"`);
			ctx.call('GET /items/:iid/comments');
			const list = await realApi('GET /items/:iid/comments', { params: { iid: story.id } });
			expect(list.items.some((x) => x.id === c.id && x.body.includes('edited')), 'edited comment not in the list');
			ctx.call('DELETE /comments/:cid');
			await realApi('DELETE /comments/:cid', { params: { cid: c.id } });
			ctx.call('GET /items/:iid/comments');
			const after = await realApi('GET /items/:iid/comments', { params: { iid: story.id } });
			expect(!after.items.some((x) => x.id === c.id), 'comment still listed after delete');
		}
	},
	{
		n: 15,
		title: 'Sprint: create, add 2 items (batch), start, complete to backlog',
		route: 'POST sprints, POST /batch, start, complete',
		async run(ctx) {
			const sid = need(ctx.s.sid, 'Space');
			const story = need(ctx.s.items.story, 'Story');
			const bug = need(ctx.s.items.bug, 'Bug');
			const start = today();
			ctx.call('POST /spaces/:sid/sprints');
			const sp = await realApi('POST /spaces/:sid/sprints', { params: { sid }, body: { name: `Smoke sprint ${start}`, start, duration: 14 } });
			ctx.s.sprintId = sp.id;
			ctx.call('POST /batch');
			const b = await realApi('POST /batch', {
				body: {
					sid,
					ops: [
						{ op: 'field', itemId: story.id, write: { field: 'sprint', value: sp.id } },
						{ op: 'field', itemId: bug.id, write: { field: 'sprint', value: sp.id } }
					]
				}
			});
			expect(b.results.every((r) => r.ok), `batch: ${b.results.map((r) => r.error ?? 'ok').join(', ')}`);
			// Another active sprint (from an earlier run) would make start refuse: complete it first.
			const space = await refreshSpace(ctx);
			for (const other of space.sprints.filter((x) => x.state === 'active' && x.id !== sp.id)) {
				ctx.call('POST /spaces/:sid/sprints/:spid/complete');
				await realApi('POST /spaces/:sid/sprints/:spid/complete', { params: { sid, spid: other.id }, body: { destination: 'backlog' } });
			}
			ctx.call('POST /spaces/:sid/sprints/:spid/start');
			const started = await realApi('POST /spaces/:sid/sprints/:spid/start', { params: { sid, spid: sp.id }, body: { name: sp.title, start, end: addDays(start, 13), goal: 'Smoke goal' } });
			expect(started.state === 'active', `sprint state after start: ${started.state}`);
			ctx.call('POST /spaces/:sid/sprints/:spid/complete');
			const done = await realApi('POST /spaces/:sid/sprints/:spid/complete', { params: { sid, spid: sp.id }, body: { destination: 'backlog' } });
			expect(done.sprint.state === 'closed', `sprint state after complete: ${done.sprint.state}`);
			expect(done.target === null, `target should be null for backlog, got ${done.target}`);
			const open = new Set(done.openItemIds);
			expect(open.has(story.id) && open.has(bug.id), `open items: ${done.openItemIds.join(', ') || 'none'}`);
			// Move the open items to the backlog the way the app does: clear their sprint through /batch.
			ctx.call('POST /batch');
			const mv = await realApi('POST /batch', { body: { sid, ops: done.openItemIds.slice(0, 10).map((id) => ({ op: 'field' as const, itemId: id, write: { field: 'sprint' as const, value: null } })) } });
			expect(mv.results.every((r) => r.ok), `move to backlog: ${mv.results.map((r) => r.error ?? 'ok').join(', ')}`);
			ctx.note(`sprint ${sp.id}: ${done.openItemIds.length} open items moved to the backlog`);
		}
	},
	{
		n: 16,
		title: 'Item detail: story children, task status timeline',
		route: 'GET /items/:iid',
		async run(ctx) {
			const sid = need(ctx.s.sid, 'Space');
			const story = need(ctx.s.items.story, 'Story');
			const task = need(ctx.s.items.task, 'Task');
			ctx.call('GET /items/:iid');
			const d = await realApi('GET /items/:iid', { params: { iid: story.id }, query: { sid } });
			expect(d.children.some((c) => c.id === ctx.s.items.subtask?.id), `story children: ${d.children.length}, subtask not among them`);
			expect(d.parent?.id === ctx.s.items.epic?.id, 'story parent is not the epic');
			ctx.call('GET /items/:iid');
			const t = await realApi('GET /items/:iid', { params: { iid: task.id }, query: { sid } });
			ctx.note(`story: ${d.children.length} child(ren), subIssues ${d.subIssues.completed}/${d.subIssues.total}; task timeline: ${t.timeline.length} status event(s)${t.timeline.length ? ` (${t.timeline.map((e) => `${e.from ?? '-'} > ${e.to ?? '-'}`).join(', ')})` : ''}`);
			expect(t.timeline.length > 0, 'no status-change events on the task (step 11 moved it 5 times)');
		}
	},
	{
		n: 17,
		title: 'Search "smoke"',
		route: 'GET /search?q=smoke',
		async run(ctx) {
			const res = await realApi('GET /search', { query: { q: 'smoke', spaces: need(ctx.s.sid, 'Space') } });
			ctx.note(`${res.results.length} result(s)${res.partial ? ' (partial)' : ''}`);
			// GitHub's search index lags a little behind new issues; 0 right after creating them is a warning, not a failure.
			if (!res.results.length) ctx.note('0 results: the search index may lag a minute behind new issues, run again');
			expect(res.results.length > 0, 'no results');
		}
	},
	{
		n: 18,
		title: 'Config: rename the board, then a stale-rev PATCH expects 409',
		route: 'PATCH /spaces/:sid/config x2',
		async run(ctx) {
			const sid = need(ctx.s.sid, 'Space');
			const sp = await refreshSpace(ctx);
			const rev = sp.config.rev;
			const boards = sp.config.boards.map((b, i) => (i === 0 ? { ...b, name: `${b.name.replace(/ \(renamed.*\)$/, '')} (renamed ${new Date().toTimeString().slice(0, 5)})` } : b));
			ctx.call('PATCH /spaces/:sid/config');
			const res = await realApi('PATCH /spaces/:sid/config', { params: { sid }, body: { rev, patch: { boards } } });
			expect(res.config.rev === rev + 1, `rev ${res.config.rev}, expected ${rev + 1}`);
			expect(res.config.boards[0]!.name === boards[0]!.name, 'board name not saved');
			ctx.call('PATCH /spaces/:sid/config (stale rev)');
			try {
				await realApi('PATCH /spaces/:sid/config', { params: { sid }, body: { rev, patch: { boards } } });
			} catch (e) {
				if (e instanceof ApiRequestError && e.status === 409) {
					ctx.note(`renamed to "${boards[0]!.name}"; stale rev ${rev} got 409 ${e.code}`);
					return;
				}
				throw e;
			}
			throw new Check('stale rev was accepted (expected 409)');
		}
	},
	{
		n: 19,
		title: 'Cleanup: close the created issues as not planned (the Project stays)',
		route: 'POST /items/:iid/close x5',
		manual: true,
		async run(ctx) {
			const sid = need(ctx.s.sid, 'Space');
			for (const [kind, it] of Object.entries(ctx.s.items)) {
				if (!it) continue;
				ctx.call('POST /items/:iid/close');
				const r = await realApi('POST /items/:iid/close', { params: { iid: it.id }, body: { sid, reason: 'not_planned' } });
				expect(r.state === 'CLOSED', `${kind} is ${r.state}`);
			}
			ctx.note(`Project left in place: ${ctx.s.projectUrl ?? '(url unknown)'}`);
		}
	}
];

/** The error text shown in the table (API error body, check message or exception). */
export function describeError(e: unknown): string {
	if (e instanceof ApiRequestError) {
		const body = { error: { code: e.code, message: e.message, ...(e.retryAfter !== undefined ? { retryAfter: e.retryAfter } : {}), ...(e.details !== undefined ? { details: e.details } : {}) } };
		return `HTTP ${e.status}\n${JSON.stringify(body, null, 2)}`;
	}
	if (e instanceof Check) return `Check failed: ${e.message}`;
	return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}
