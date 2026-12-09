/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Comment, Item, ItemDetail, ItemRef, Label, LiveHint, Priority, Repo, Space, SpaceConfig, SpaceDetail, Sprint, StatusOption, User } from '@boardapp/shared';
import { renderMarkdown } from './markdown';
import { MockNotifications, seedNotifications } from './notifications';
import { LABELS, ME, PRIORITIES, REPOS, SPACE, SPRINTS, STATUSES, USERS, seedComments, seedConfig, seedItems, type MockItem } from './seed';

export class MockError extends Error {
	constructor(
		public status: number,
		public code: string,
		message: string,
		public retryAfter?: number
	) {
		super(message);
	}
}

type Input = { params: Record<string, string>; query: Record<string, string>; body: any };
type Handler = (i: Input) => unknown;

interface SpaceState {
	space: Space;
	config: SpaceConfig;
	statuses: StatusOption[];
	priorities: Priority[];
	sprints: Sprint[];
	repos: Repo[];
	labels: Label[];
	items: MockItem[];
	comments: Record<string, Comment[]>;
	permission: 'read' | 'write' | 'admin';
}

const clone = <T>(v: T): T => structuredClone(v);
const nowIso = () => new Date().toISOString();
let seq = 1000;
const nid = (p: string) => `${p}_${++seq}`;
/** Same idea as the Worker's label palette (colours picked for labels created without one). */
const MOCK_LABEL_PALETTE = ['0e8a16', '1d76db', 'b60205', 'd93f0b', 'fbca04', '5319e7', '006b75', 'e99695', 'c5def5', 'bfd4f2'];
/** Someone who can be @mentioned but not assigned (no repo access). */
const MENTION_ONLY: User = { nodeId: 'U_jo', login: 'jo-review', name: 'Jo Reviewer', avatarUrl: null, assignable: false };

export type HintListener = (sid: string, hint: LiveHint) => void;

/** In-memory implementation of the shared route contract. One instance per page load. */
export class MockServer {
	signedIn = true;
	spaces = new Map<string, SpaceState>();
	listeners = new Set<HintListener>();
	/** Set to a route key (for example 'POST /items/:iid/rank') to make its next call fail, to test rollback. */
	failNext: string | null = null;
	batchCalls = 0;
	filters: { id: string; name: string; query: string; spaceId: string | null; starred: boolean }[] = [];
	notes = new MockNotifications(seedNotifications(SPACE.id, SPACE.key));

	constructor() {
		this.reset();
	}

	reset() {
		this.spaces.clear();
		const items = seedItems();
		this.spaces.set(SPACE.id, {
			space: clone(SPACE),
			config: seedConfig(),
			statuses: clone(STATUSES),
			priorities: clone(PRIORITIES),
			sprints: clone(SPRINTS),
			repos: [clone(REPOS[0]!)],
			labels: clone(LABELS),
			items,
			comments: seedComments(),
			permission: 'admin'
		});
	}

	/** Plain data, so the mock can survive a page reload (sessionStorage). */
	snapshot(): string {
		return JSON.stringify({ seq, signedIn: this.signedIn, spaces: [...this.spaces.entries()], notes: this.notes.state });
	}
	restore(json: string): boolean {
		try {
			const d = JSON.parse(json) as { seq: number; spaces: [string, SpaceState][] };
			if (!Array.isArray(d.spaces) || !d.spaces.length) return false;
			this.spaces = new Map(d.spaces);
			seq = Math.max(seq, d.seq ?? 0);
			const notes = (d as { notes?: MockNotifications['state'] }).notes;
			if (notes?.items) this.notes.state = notes;
			return true;
		} catch {
			return false;
		}
	}

	emit(sid: string, hint: LiveHint) {
		for (const l of this.listeners) l(sid, hint);
	}

	/* ---------- helpers ---------- */

	st(sid: string): SpaceState {
		const s = this.spaces.get(sid);
		if (!s) throw new MockError(404, 'not_found', 'Space not found');
		return s;
	}
	write(s: SpaceState) {
		if (s.permission === 'read') throw new MockError(403, 'forbidden', 'You have read access to this space');
	}
	findItem(iid: string): { s: SpaceState; it: MockItem } {
		for (const s of this.spaces.values()) {
			const it = s.items.find((x) => x.id === iid);
			if (it) return { s, it };
		}
		throw new MockError(404, 'not_found', 'Work item not found');
	}
	/** Like the Worker: single-item responses have position -1, except rank and create-with-afterItemId (GitHub reports the new order there). */
	toItem(s: SpaceState, it: MockItem, inList = false): Item {
		const kids = s.items.filter((x) => x.parentId === it.id);
		const {
			body: _b,
			createdAt: _c,
			author: _a,
			blockedBy: _bb,
			related: _r,
			timeline: _t,
			watching: _w,
			...rest
		} = it;
		return clone({ ...rest, position: inList ? rest.position : -1, subIssues: { total: kids.length, completed: kids.filter((k) => k.state === 'CLOSED').length } });
	}
	ref(it: MockItem): ItemRef {
		return { id: it.id, key: it.key, number: it.number, repoName: it.repoName, title: it.title, state: it.state, type: it.type, statusId: it.statusId };
	}
	touch(s: SpaceState, it: MockItem, by = ME.login) {
		it.updatedAt = nowIso();
		this.emit(s.space.id, { t: 'items', ids: [it.id], by, at: it.updatedAt });
	}
	setStatus(s: SpaceState, it: MockItem, statusId: string | null, actor: User = ME) {
		if (statusId && !s.statuses.some((x) => x.id === statusId)) throw new MockError(400, 'invalid', 'Unknown status');
		if (it.statusId !== statusId) it.timeline.push({ at: nowIso(), actor, from: it.statusId, to: statusId });
		const changed = it.statusId !== statusId;
		it.statusId = statusId;
		// Someone else moved an item assigned to you: it lands in your inbox.
		if (changed && actor.login !== ME.login && it.assignees.some((a) => a.login === ME.login))
			this.notes.add({ spaceId: s.space.id, spaceKey: s.space.key, issueId: it.id, issueKey: it.key, number: it.number, kind: 'status_changed', actorLogin: actor.login, summary: `moved ${it.key} to ${s.statuses.find((x) => x.id === statusId)?.name ?? 'no status'}` });
		const cat = s.statuses.find((x) => x.id === statusId)?.category;
		if (cat === 'done' && it.state === 'OPEN') {
			it.state = 'CLOSED';
			it.stateReason = 'COMPLETED';
		} else if (cat !== 'done' && it.state === 'CLOSED') {
			it.state = 'OPEN';
			it.stateReason = 'REOPENED';
		}
	}
	applyField(s: SpaceState, it: MockItem, w: { field: string; value: any }) {
		switch (w.field) {
			case 'status':
				this.setStatus(s, it, w.value);
				break;
			case 'priority':
				if (w.value && !s.priorities.some((p) => p.id === w.value)) throw new MockError(400, 'invalid', 'Unknown priority');
				it.priorityId = w.value;
				break;
			case 'sprint':
				if (w.value && !s.sprints.some((p) => p.id === w.value)) throw new MockError(400, 'invalid', 'Unknown sprint');
				it.sprintId = w.value;
				break;
			case 'points':
				it.points = w.value;
				break;
			case 'due':
				it.dueDate = w.value;
				break;
			default:
				throw new MockError(400, 'invalid', 'Unknown field');
		}
	}
	rank(s: SpaceState, it: MockItem, afterItemId: string | null) {
		const list = [...s.items].sort((a, b) => a.position - b.position).filter((x) => x.id !== it.id);
		const idx = afterItemId ? list.findIndex((x) => x.id === afterItemId) + 1 : 0;
		if (afterItemId && idx === 0) throw new MockError(400, 'invalid', 'afterItemId is not in this space');
		list.splice(idx, 0, it);
		list.forEach((x, i) => (x.position = (i + 1) * 1000));
	}
	setAssignees(it: MockItem, logins: string[]) {
		it.assignees = logins.map((l) => USERS.find((u) => u.login === l) ?? { login: l, name: null, avatarUrl: null });
	}
	setLabels(s: SpaceState, it: MockItem, names: string[]) {
		it.labels = names.map((n) => {
			let l = s.labels.find((x) => x.name.toLowerCase() === n.toLowerCase());
			if (!l) {
				l = { name: n, color: 'ededed' };
				s.labels.push(l);
			}
			return clone(l);
		});
		it.flagged = it.labels.some((l) => l.name === 'flagged');
	}
	detail(s: SpaceState, it: MockItem): ItemDetail {
		const byId = (id: string) => s.items.find((x) => x.id === id);
		const parent = it.parentId ? byId(it.parentId) : undefined;
		return {
			...this.toItem(s, it, true),
			body: it.body,
			bodyHTML: renderMarkdown(it.body),
			author: it.author,
			createdAt: it.createdAt,
			url: `https://github.com/${it.repoName}/issues/${it.number}`,
			parent: parent ? this.ref(parent) : null,
			children: s.items.filter((x) => x.parentId === it.id).sort((a, b) => a.position - b.position).map((x) => this.ref(x)),
			blockedBy: it.blockedBy.map(byId).filter(Boolean).map((x) => this.ref(x!)),
			blocking: s.items.filter((x) => x.blockedBy.includes(it.id)).map((x) => this.ref(x)),
			relatedRefs: it.related.map(byId).filter(Boolean).map((x) => this.ref(x!)),
			timeline: clone(it.timeline),
			viewerCanUpdate: s.permission !== 'read',
			watching: it.watching
		};
	}
	comment(c: Comment): Comment {
		return { ...clone(c), bodyHTML: renderMarkdown(c.body) };
	}
	findComment(cid: string): { s: SpaceState; list: Comment[]; c: Comment; iid: string } {
		for (const s of this.spaces.values())
			for (const [iid, list] of Object.entries(s.comments)) {
				const c = list.find((x) => x.id === cid);
				if (c) return { s, list, c, iid };
			}
		throw new MockError(404, 'not_found', 'Comment not found');
	}
	sprintEnd(sp: Sprint): string {
		const d = new Date(sp.startDate + 'T00:00:00Z');
		d.setUTCDate(d.getUTCDate() + sp.duration - 1);
		return d.toISOString().slice(0, 10);
	}
	days(start: string, end: string) {
		return Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 86400_000) + 1);
	}
	syncSprintConfig(s: SpaceState) {
		s.config.sprints = Object.fromEntries(s.sprints.map((x) => [x.id, { state: x.state, goal: x.goal ?? null, completedAt: x.completedAt ?? null }]));
		s.config.rev++;
	}

	/* ---------- routes ---------- */

	routes: Record<string, Handler> = {
		'POST /auth/logout': () => {
			this.signedIn = false;
			return null;
		},
		'GET /me': () => ({ user: clone(ME), scopes: ['repo', 'project', 'read:org'], orgs: [{ login: 'acme', avatarUrl: null, blocksApp: false }] }),
		'GET /spaces': () => ({ spaces: [...this.spaces.values()].map((s) => clone(s.space)) }),
		'GET /repos': ({ query }) => ({
			repos: REPOS.filter((r) => (!query.owner || r.owner === query.owner) && (!query.q || r.name.includes(query.q))).map(clone)
		}),
		'POST /spaces': ({ body }) => {
			const key = String(body.key);
			if ([...this.spaces.values()].some((s) => s.space.key === key)) throw new MockError(409, 'conflict', `The key ${key} is already used by another space`);
			const id = body.spaceId ?? nid('sp');
			const repos = REPOS.filter((r) => body.repoIds.includes(r.id));
			const space: Space = { ...clone(SPACE), id, projectId: nid('PVT'), ownerLogin: body.owner, key, name: body.name, projectNumber: seq % 100, syncMode: 'poll' };
			const cfg = seedConfig();
			cfg.key = key;
			cfg.name = body.name;
			cfg.rev = 0;
			cfg.defaultRepo = repos[0]!.id;
			cfg.boards[0]!.name = `${key} board`;
			cfg.boards[0]!.type = body.template;
			cfg.boards[0]!.customFilters = [];
			cfg.boards[0]!.estimation = body.template === 'scrum' ? 'points' : 'none';
			cfg.sprints = {};
			this.spaces.set(id, {
				space,
				config: cfg,
				statuses: clone(STATUSES),
				priorities: clone(PRIORITIES),
				sprints: [],
				repos: clone(repos),
				labels: clone(LABELS),
				items: [],
				comments: {},
				permission: 'admin'
			});
			const steps = [
				'Create the GitHub Project',
				'Link the repositories',
				'Set up the Status field',
				'Add Priority, Sprint, Story points and Due date fields',
				'Write the space settings',
				'Save the space'
			].map((step) => ({ step, status: 'done' as const }));
			return { space, steps, spaceId: id };
		},
		'GET /spaces/:sid': ({ params }): SpaceDetail => {
			const s = this.st(params.sid!);
			return { ...clone(s.space), config: clone(s.config), statuses: clone(s.statuses), priorities: clone(s.priorities), sprints: clone(s.sprints), repos: clone(s.repos), viewerPermission: s.permission };
		},
		'PATCH /spaces/:sid/config': ({ params, body }) => {
			const s = this.st(params.sid!);
			if (s.permission !== 'admin') throw new MockError(403, 'forbidden', 'Only space admins can change settings');
			if (body.rev !== s.config.rev) throw new MockError(409, 'conflict', 'Settings changed since you opened them. Reload and try again.');
			s.config = { ...s.config, ...clone(body.patch), rev: s.config.rev + 1 };
			this.emit(s.space.id, { t: 'config', rev: s.config.rev, by: ME.login, at: nowIso() });
			return { config: clone(s.config) };
		},
		'PUT /spaces/:sid/statuses': ({ params, body }) => {
			const s = this.st(params.sid!);
			if (s.permission !== 'admin') throw new MockError(403, 'forbidden', 'Only space admins can change statuses');
			const next: StatusOption[] = body.options.map((o: any) => ({ ...o, id: o.id ?? nid('st') }));
			const keep = new Set(next.map((o) => o.id));
			for (const old of s.statuses)
				if (!keep.has(old.id) && !body.moves?.[old.id])
					throw Object.assign(new MockError(400, 'move_required', `Choose where items with ${old.name} go`), { details: { optionId: old.id } });
			for (const it of s.items)
				if (it.statusId && !keep.has(it.statusId)) {
					const to = body.moves?.[it.statusId] ?? null;
					it.statusId = to && keep.has(to) ? to : null;
				}
			s.statuses = next;
			s.config.statusMeta = Object.fromEntries(next.map((o) => [o.id, { category: o.category }]));
			for (const b of s.config.boards) for (const c of b.columns) c.statuses = c.statuses.filter((x) => keep.has(x));
			s.config.rev++;
			this.emit(s.space.id, { t: 'config', rev: s.config.rev, by: ME.login, at: nowIso() });
			return { statuses: clone(next), pendingMoves: 0 };
		},
		'PUT /spaces/:sid/priorities': ({ params, body }) => {
			const s = this.st(params.sid!);
			s.priorities = body.options.map((o: any) => ({ ...o, id: o.id ?? nid('pr') }));
			return { priorities: clone(s.priorities) };
		},
		'GET /spaces/:sid/labels': ({ params }) => ({ labels: clone(this.st(params.sid!).labels) }),
		'PUT /spaces/:sid/labels': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.write(s);
			for (const op of body.ops) {
				if (op.op === 'create') {
					if (s.labels.some((l) => l.name.toLowerCase() === op.name.toLowerCase())) throw new MockError(409, 'conflict', `Label ${op.name} exists`);
					// Like the Worker: no colour means a palette colour the space does not use yet.
					const used = new Set(s.labels.map((l) => l.color.toLowerCase()));
					const color = op.color ?? MOCK_LABEL_PALETTE.find((c) => !used.has(c)) ?? MOCK_LABEL_PALETTE[0]!;
					s.labels.push({ name: op.name, color, description: op.description ?? null });
				} else if (op.op === 'rename') {
					const l = s.labels.find((x) => x.name === op.name);
					if (l) {
						l.name = op.newName;
						if (op.color) l.color = op.color;
					}
				} else s.labels = s.labels.filter((x) => x.name !== op.name);
			}
			return { labels: clone(s.labels) };
		},
		'GET /spaces/:sid/work-types': () => ({
			mode: 'native',
			workTypes: [
				{ id: 'IT_epic', name: 'Epic', level: 1, source: 'native', color: 'PURPLE' },
				{ id: 'IT_story', name: 'Story', level: 0, source: 'native', color: 'GREEN' },
				{ id: 'IT_task', name: 'Task', level: 0, source: 'native', color: 'BLUE' },
				{ id: 'IT_bug', name: 'Bug', level: 0, source: 'native', color: 'RED' },
				{ id: 'IT_subtask', name: 'Subtask', level: -1, source: 'native', color: 'GRAY' }
			]
		}),
		'GET /spaces/:sid/components': ({ params }) => {
			const s = this.st(params.sid!);
			return { components: Object.entries(s.config.components).map(([name, c]) => ({ name, ...c })) };
		},
		'GET /spaces/:sid/versions': () => ({
			versions: [
				{ title: 'v0.1', state: 'open', dueOn: '2026-12-20', milestones: [] },
				{ title: 'v0.2', state: 'open', dueOn: null, milestones: [] }
			]
		}),
		'GET /spaces/:sid/members': ({ query }) => ({
			users: [...USERS.map((u) => ({ ...u, assignable: true })), MENTION_ONLY].filter((u) => !query.q || u.login.includes(query.q.toLowerCase()) || (u.name ?? '').toLowerCase().includes(query.q.toLowerCase())).map(clone)
		}),

		/* items */
		'GET /spaces/:sid/items': ({ params }) => {
			const s = this.st(params.sid!);
			return { items: [...s.items].sort((a, b) => a.position - b.position).map((x) => this.toItem(s, x, true)), cursor: null };
		},
		'POST /spaces/:sid/items': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.write(s);
			const n = Math.max(0, ...s.items.map((x) => x.number)) + 1;
			const repo = s.repos.find((r) => r.id === body.repo) ?? s.repos[0]!;
			const it: MockItem = {
				id: `I_${n}_${s.space.key}`,
				projectItemId: nid('PVTI'),
				repo: repo.id,
				repoName: repo.fullName,
				number: n,
				key: s.repos.length > 1 ? `${s.space.key}-${repo.name}-${n}` : `${s.space.key}-${n}`,
				title: body.title,
				type: body.type ?? null,
				statusId: s.config.boards[0]?.columns[0]?.statuses[0] ?? s.statuses[0]?.id ?? null,
				priorityId: null,
				sprintId: null,
				points: null,
				dueDate: null,
				assignees: [],
				labels: [],
				milestone: null,
				parentId: body.parentId ?? null,
				subIssues: { total: 0, completed: 0 },
				flagged: false,
				state: 'OPEN',
				stateReason: null,
				position: (Math.max(0, ...s.items.map((x) => x.position)) || 0) + 1000,
				updatedAt: nowIso(),
				body: body.body ?? '',
				createdAt: nowIso(),
				author: ME,
				blockedBy: [],
				related: [],
				timeline: [],
				watching: true
			};
			s.items.push(it);
			for (const w of body.fields ?? []) this.applyField(s, it, w);
			if (body.assignees) this.setAssignees(it, body.assignees);
			if (body.labels) this.setLabels(s, it, body.labels);
			if (body.afterItemId !== undefined) this.rank(s, it, body.afterItemId);
			this.touch(s, it);
			return body.afterItemId !== undefined ? { ...this.toItem(s, it), position: it.position } : this.toItem(s, it);
		},
		'GET /spaces/:sid/items/by-number/:n': ({ params, query }) => {
			const s = this.st(params.sid!);
			const want = query.repo?.toLowerCase();
			const repo = want ? s.repos.find((r) => r.id.toLowerCase() === want || r.fullName.toLowerCase() === want || r.name.toLowerCase() === want) : s.repos[0];
			const it = repo && s.items.find((x) => x.repo === repo.id && x.number === Number(params.n));
			if (!it) throw new MockError(404, 'not_found', 'Item not found');
			return this.detail(s, it);
		},
		'GET /items/:iid': ({ params }) => {
			const { s, it } = this.findItem(params.iid!);
			return this.detail(s, it);
		},
		'PATCH /items/:iid': ({ params, body }) => {
			const { s, it } = this.findItem(params.iid!);
			this.write(s);
			if (body.title !== undefined) it.title = body.title;
			if (body.body !== undefined) it.body = body.body;
			if (body.type !== undefined) it.type = body.type;
			if (body.milestone !== undefined) it.milestone = body.milestone;
			if (body.assignees) this.setAssignees(it, body.assignees);
			if (body.labels) this.setLabels(s, it, body.labels);
			this.touch(s, it);
			return this.toItem(s, it);
		},
		'PATCH /items/:iid/fields': ({ params, body }) => {
			const { s, it } = this.findItem(params.iid!);
			this.write(s);
			this.applyField(s, it, body);
			this.touch(s, it);
			return this.toItem(s, it);
		},
		'POST /items/:iid/rank': ({ params, body }) => {
			const { s, it } = this.findItem(params.iid!);
			this.write(s);
			if (body.statusOptionId) this.setStatus(s, it, body.statusOptionId);
			this.rank(s, it, body.afterItemId);
			this.touch(s, it);
			return { ...this.toItem(s, it), position: it.position };
		},
		'POST /items/:iid/children': ({ params, body }) => {
			const { s, it } = this.findItem(params.iid!);
			const { it: child } = this.findItem(body.childId);
			child.parentId = it.id;
			this.touch(s, child);
			return { ok: true };
		},
		'DELETE /items/:iid/children/:cid': ({ params }) => {
			const { s, it: child } = this.findItem(params.cid!);
			child.parentId = null;
			this.touch(s, child);
			return { ok: true };
		},
		'POST /items/:iid/blocked-by': ({ params, body }) => {
			const { s, it } = this.findItem(params.iid!);
			if (body.issueId === it.id) throw new MockError(400, 'invalid', 'An item cannot block itself');
			if (!it.blockedBy.includes(body.issueId)) it.blockedBy.push(body.issueId);
			this.touch(s, it);
			return { ok: true };
		},
		'DELETE /items/:iid/blocked-by': ({ params, body }) => {
			const { s, it } = this.findItem(params.iid!);
			it.blockedBy = it.blockedBy.filter((x) => x !== body.issueId);
			this.touch(s, it);
			return { ok: true };
		},
		'POST /items/:iid/relates': ({ params, body }) => {
			const { s, it } = this.findItem(params.iid!);
			if (!it.related.includes(body.issueId)) it.related.push(body.issueId);
			this.touch(s, it);
			return { ok: true };
		},
		'POST /items/:iid/close': ({ params, body }) => {
			const { s, it } = this.findItem(params.iid!);
			this.write(s);
			it.state = 'CLOSED';
			it.stateReason = body.reason === 'completed' ? 'COMPLETED' : body.reason === 'duplicate' ? 'DUPLICATE' : 'NOT_PLANNED';
			const done = s.statuses.find((x) => x.category === 'done');
			if (done) this.setStatus(s, it, done.id);
			it.state = 'CLOSED';
			if (body.duplicateOf) it.related.push(body.duplicateOf);
			this.touch(s, it);
			return this.toItem(s, it);
		},
		'DELETE /items/:iid': ({ params }) => {
			const { s, it } = this.findItem(params.iid!);
			this.write(s);
			s.items = s.items.filter((x) => x.id !== it.id);
			this.emit(s.space.id, { t: 'items', ids: [it.id], by: ME.login, at: nowIso() });
			return null;
		},
		'GET /items/:iid/comments': ({ params }) => {
			const { s } = this.findItem(params.iid!);
			return { items: (s.comments[params.iid!] ?? []).map((c) => this.comment(c)), cursor: null };
		},
		'POST /items/:iid/comments': ({ params, body }) => {
			const { s, it } = this.findItem(params.iid!);
			const c: Comment = { id: nid('C'), author: clone(ME), body: body.body, bodyHTML: '', createdAt: nowIso(), updatedAt: nowIso(), viewerCanUpdate: true, viewerCanDelete: true };
			(s.comments[it.id] ??= []).push(c);
			this.emit(s.space.id, { t: 'comments', itemId: it.id, by: ME.login, at: nowIso() });
			return this.comment(c);
		},
		'PATCH /comments/:cid': ({ params, body }) => {
			const { c } = this.findComment(params.cid!);
			if (!c.viewerCanUpdate) throw new MockError(403, 'forbidden', 'You can only edit your own comments');
			c.body = body.body;
			c.updatedAt = nowIso();
			const found = this.findComment(params.cid!);
			this.emit(found.s.space.id, { t: 'comments', itemId: found.iid, by: ME.login, at: nowIso() });
			return this.comment(c);
		},
		'DELETE /comments/:cid': ({ params }) => {
			const { s, c, iid } = this.findComment(params.cid!);
			if (!c.viewerCanDelete) throw new MockError(403, 'forbidden', 'You can only delete your own comments');
			s.comments[iid] = s.comments[iid]!.filter((x) => x.id !== c.id);
			this.emit(s.space.id, { t: 'comments', itemId: iid, by: ME.login, at: nowIso() });
			return null;
		},
		'PUT /items/:iid/watch': ({ params }) => {
			this.findItem(params.iid!).it.watching = true;
			return { ok: true };
		},
		'DELETE /items/:iid/watch': ({ params }) => {
			this.findItem(params.iid!).it.watching = false;
			return { ok: true };
		},
		'POST /batch': ({ body }) => {
			const s = this.st(body.sid);
			this.write(s);
			this.batchCalls++;
			const results = body.ops.map((op: any) => {
				try {
					const it = s.items.find((x) => x.id === op.itemId);
					if (!it) throw new MockError(404, 'not_found', 'Item not found');
					if (op.op === 'field') this.applyField(s, it, op.write);
					else if (op.op === 'rank') this.rank(s, it, op.afterItemId);
					else if (op.op === 'labels')
						this.setLabels(s, it, [...it.labels.map((l) => l.name).filter((n) => !(op.remove ?? []).includes(n)), ...(op.add ?? [])]);
					else if (op.op === 'assignees')
						this.setAssignees(it, [...it.assignees.map((a) => a.login).filter((n) => !(op.remove ?? []).includes(n)), ...(op.add ?? [])]);
					it.updatedAt = nowIso();
					return { ok: true, item: this.toItem(s, it) };
				} catch (e) {
					return { ok: false, error: (e as Error).message };
				}
			});
			this.emit(s.space.id, { t: 'items', ids: body.ops.map((o: any) => o.itemId), by: ME.login, at: nowIso() });
			// Every third batch call asks the client to slow down, so the app's backoff path runs.
			return this.batchCalls % 3 === 0 ? { results, retryAfter: 1 } : { results };
		},
		'POST /markdown': ({ body }) => ({ html: renderMarkdown(body.text) }),

		/* sprints */
		'POST /spaces/:sid/sprints': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.write(s);
			const sp: Sprint = { id: nid('it'), title: body.name, startDate: body.start, duration: body.duration, state: 'future', goal: null, completedAt: null };
			s.sprints.push(sp);
			this.syncSprintConfig(s);
			this.emit(s.space.id, { t: 'sprints', by: ME.login, at: nowIso() });
			return clone(sp);
		},
		'PATCH /spaces/:sid/sprints/:spid': ({ params, body }) => {
			const s = this.st(params.sid!);
			const sp = s.sprints.find((x) => x.id === params.spid);
			if (!sp) throw new MockError(404, 'not_found', 'Sprint not found');
			const end = body.end ?? this.sprintEnd(sp);
			if (body.name) sp.title = body.name;
			if (body.start) sp.startDate = body.start;
			sp.duration = this.days(sp.startDate, end);
			if (body.goal !== undefined) sp.goal = body.goal;
			this.syncSprintConfig(s);
			this.emit(s.space.id, { t: 'sprints', by: ME.login, at: nowIso() });
			return clone(sp);
		},
		'DELETE /spaces/:sid/sprints/:spid': ({ params }) => {
			const s = this.st(params.sid!);
			s.sprints = s.sprints.filter((x) => x.id !== params.spid);
			for (const it of s.items) if (it.sprintId === params.spid) it.sprintId = null;
			this.syncSprintConfig(s);
			this.emit(s.space.id, { t: 'sprints', by: ME.login, at: nowIso() });
			return null;
		},
		'POST /spaces/:sid/sprints/:spid/start': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.write(s);
			if (s.sprints.some((x) => x.state === 'active')) throw new MockError(409, 'conflict', 'Another sprint is already active. Complete it first.');
			const sp = s.sprints.find((x) => x.id === params.spid);
			if (!sp) throw new MockError(404, 'not_found', 'Sprint not found');
			Object.assign(sp, { title: body.name, startDate: body.start, duration: this.days(body.start, body.end), goal: body.goal ?? null, state: 'active' });
			this.syncSprintConfig(s);
			this.emit(s.space.id, { t: 'sprints', by: ME.login, at: nowIso() });
			return clone(sp);
		},
		'POST /spaces/:sid/sprints/:spid/complete': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.write(s);
			const sp = s.sprints.find((x) => x.id === params.spid);
			if (!sp) throw new MockError(404, 'not_found', 'Sprint not found');
			let target: string | null = null;
			if (body.destination === 'new') {
				const start = new Date(Date.parse(this.sprintEnd(sp)) + 86400_000).toISOString().slice(0, 10);
				const next: Sprint = { id: nid('it'), title: `${s.space.key} Sprint ${s.sprints.length}`, startDate: start, duration: 14, state: 'future', goal: null, completedAt: null };
				s.sprints.push(next);
				target = next.id;
			} else if (body.destination !== 'backlog') target = body.destination;
			const open = s.items.filter((x) => x.sprintId === sp.id && x.state === 'OPEN').map((x) => x.id);
			sp.state = 'closed';
			sp.completedAt = nowIso();
			this.syncSprintConfig(s);
			this.emit(s.space.id, { t: 'sprints', by: ME.login, at: nowIso() });
			return { openItemIds: open, target, sprint: clone(sp) };
		},

		/* search, filters, notifications */
		'GET /search': ({ query }) => {
			const q = (query.q ?? '').toLowerCase().trim();
			const results = [];
			for (const s of this.spaces.values())
				for (const it of s.items)
					if (!q || it.title.toLowerCase().includes(q) || it.key.toLowerCase() === q || it.key.toLowerCase().includes(q))
						results.push({ spaceId: s.space.id, spaceKey: s.space.key, item: this.toItem(s, it, true) });
			return { results: results.slice(0, 50), cursor: null, partial: false };
		},
		'GET /filters': () => ({ filters: clone(this.filters) }),
		...this.notes.routes()
	};
}
