/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Comment, Item, ItemDetail, ItemRef, Label, LiveHint, Notification, Priority, Repo, Space, SpaceConfig, SpaceDetail, Sprint, StatusOption, User, Version } from '@boardapp/shared';
import { compileQuery, parseQuery } from '@boardapp/shared';
import { renderMarkdown } from './markdown';
import { isMoveAllowed } from '@boardapp/shared/workflow';
import { workflowBlocked } from './workflow';
import { sprintMetaPatch } from './sprint-meta';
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
	/** Fix versions (milestones). Created on first use, so older saved mock state still loads. */
	versions?: Version[];
}

const SEED_VERSIONS: Version[] = [
	{ title: 'v0.1', description: 'First beta for the team', state: 'open', dueOn: '2026-12-20', milestones: [] },
	{ title: 'v0.2', description: null, state: 'open', dueOn: null, milestones: [] },
	{ title: 'v0.0.9', description: 'Internal preview', state: 'closed', dueOn: '2026-11-28', milestones: [] }
];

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
	/** This copy offers the sign-in with chosen repositories, and the person used it (GitHub App). */
	chosenRepos = false;
	/** This copy has customer tickets turned on (TICKETS=on). */
	tickets = false;
	/** Set by DELETE /me (tests check it). */
	accountDeleted = false;
	spaces = new Map<string, SpaceState>();
	listeners = new Set<HintListener>();
	/** Set to a route key (for example 'POST /items/:iid/rank') to make its next call fail, to test rollback. */
	failNext: string | null = null;
	/** Extra delay per route key in ms (e2e: replies that arrive out of order, as on real GitHub). */
	slow: Record<string, number> = {};
	batchCalls = 0;
	/** The `notify` flag of each POST /batch (e2e: bulk changes with notifications off). */
	batchNotify: (boolean | null)[] = [];
	changesCalls = 0;
	/** Full list reads and `?ids=` reads of GET /spaces/:sid/items (tests check hints use the second). */
	listCalls = 0;
	idCalls = 0;
	/** Sprint complete answers at most this many open items per call, with a cursor (REV-02). */
	completeChunk: number | null = null;
	completeCalls: { destination: string; cursor: string | null }[] = [];
	/** Next `GET /spaces/:sid/changes` answers `full: true` (a Project field edit on github.com). */
	changesFull = false;
	/**
	 * github.com edits waiting for the next changes check (githubEdit). Like the Worker, the check turns them into
	 * notifications for the people on the item, unless the space or the person turned github.com changes off.
	 */
	githubQueue: { sid: string; iid: string; actor: string; kind: Notification['kind']; summary: string; targets?: string[]; exclude?: string[] }[] = [];
	/** Space toggle "Notify about changes made on github.com" (platform.ts keeps it with the notification rules). */
	githubSpaceOn: (sid: string) => boolean = () => true;
	filters: { id: string; name: string; query: string; spaceId: string | null; starred: boolean }[] = [
		{ id: 'F_seed1', name: 'My open bugs', query: 'type = Bug AND assignee = currentUser() AND statusCategory != Done ORDER BY priority DESC', spaceId: null, starred: true },
		{ id: 'F_seed2', name: 'High priority on the board', query: '?prio=pr_highest,pr_high', spaceId: 'sp_app', starred: false }
	];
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
		return JSON.stringify({ seq, signedIn: this.signedIn, spaces: [...this.spaces.entries()], notes: this.notes.state, filters: this.filters });
	}
	restore(json: string): boolean {
		try {
			const d = JSON.parse(json) as { seq: number; spaces: [string, SpaceState][] };
			if (!Array.isArray(d.spaces) || !d.spaces.length) return false;
			this.spaces = new Map(d.spaces);
			seq = Math.max(seq, d.seq ?? 0);
			const notes = (d as { notes?: MockNotifications['state'] }).notes;
			if (notes?.items) this.notes.state = notes;
			const filters = (d as { filters?: MockServer['filters'] }).filters;
			if (Array.isArray(filters)) this.filters = filters;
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
	versions(s: SpaceState): Version[] {
		return (s.versions ??= clone(SEED_VERSIONS));
	}
	admin(s: SpaceState) {
		if (s.permission !== 'admin') throw new MockError(403, 'forbidden', 'Only space admins can change components');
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
		// author, createdAt and watching stay: the Reporter, Created and Watching filters read them.
		const { body: _b, blockedBy: _bb, related: _r, timeline: _t, ...rest } = it;
		return clone({ ...rest, position: inList ? rest.position : -1, subIssues: { total: kids.length, completed: kids.filter((k) => k.state === 'CLOSED').length } });
	}
	ref(it: MockItem): ItemRef {
		return { id: it.id, key: it.key, number: it.number, repoName: it.repoName, title: it.title, state: it.state, type: it.type, statusId: it.statusId };
	}
	/**
	 * An edit made on github.com: no live hint, only `updatedAt` moves (seen by GET /spaces/:sid/changes). Title,
	 * state, status, assignee and comment changes also queue a notification for the next changes check.
	 */
	githubEdit(
		iid: string,
		patch: Partial<Pick<MockItem, 'title' | 'state' | 'statusId' | 'points'>> & { assign?: string; comment?: string },
		actor = 'riya-k'
	) {
		const { s, it } = this.findItem(iid);
		const { assign, comment, ...fields } = patch;
		const q = (kind: Notification['kind'], summary: string, targets?: string[], exclude?: string[]) => this.githubQueue.push({ sid: s.space.id, iid, actor, kind, summary, targets, exclude });
		if (fields.title !== undefined && fields.title !== it.title) q('renamed', `renamed ${it.key} to ${fields.title}`);
		if (fields.state && fields.state !== it.state) q('status_changed', fields.state === 'CLOSED' ? `closed ${it.key}` : `reopened ${it.key}`);
		if (fields.statusId !== undefined && fields.statusId !== it.statusId) q('status_changed', `moved ${it.key} to ${s.statuses.find((x) => x.id === fields.statusId)?.name ?? 'no status'}`);
		if (assign) {
			const u = USERS.find((x) => x.login === assign) ?? { nodeId: `U_${assign}`, login: assign, name: null, avatarUrl: null };
			if (!it.assignees.some((a) => a.login === assign)) it.assignees.push(u);
			q('assigned', `assigned you ${it.key}: ${fields.title ?? it.title}`, [assign]);
		}
		if (comment) {
			const mentions = [...comment.matchAll(/(^|\s)@([A-Za-z0-9-]+)/g)].map((m) => m[2]!.toLowerCase());
			if (mentions.length) q('mentioned', `mentioned you in a comment on ${it.key}`, mentions);
			// Like the Worker: people the comment mentions hear "mentioned" instead of "commented".
			q('commented', `commented on ${it.key}`, undefined, mentions);
		}
		Object.assign(it, fields);
		it.updatedAt = new Date(Date.now() + 1).toISOString();
	}
	/** The changes check: send the queued github.com edits of this space (once), like the Worker's github-notify.ts. */
	flushGithub(sid: string) {
		const s = this.st(sid);
		const mine = this.githubQueue.filter((e) => e.sid === sid);
		this.githubQueue = this.githubQueue.filter((e) => e.sid !== sid);
		if (!this.githubSpaceOn(sid)) return;
		for (const e of mine) {
			const it = s.items.find((x) => x.id === e.iid);
			if (!it || e.actor === ME.login) continue;
			const me = ME.login.toLowerCase();
			const onItem = it.assignees.some((a) => a.login === ME.login) || it.author?.login === ME.login || it.watching;
			if (e.targets ? !e.targets.includes(me) : !onItem) continue;
			if (e.exclude?.includes(me)) continue;
			this.notes.add({ spaceId: sid, spaceKey: s.space.key, issueId: it.id, issueKey: it.key, number: it.number, kind: e.kind, actorLogin: e.actor, summary: e.summary }, { fromGithub: true });
		}
	}
	touch(s: SpaceState, it: MockItem, by = ME.login) {
		it.updatedAt = nowIso();
		this.emit(s.space.id, { t: 'items', ids: [it.id], by, at: it.updatedAt });
	}
	setStatus(s: SpaceState, it: MockItem, statusId: string | null, actor: User = ME) {
		if (statusId && !s.statuses.some((x) => x.id === statusId)) throw new MockError(400, 'invalid', 'Unknown status');
		if (statusId && actor.login === ME.login && !isMoveAllowed(s.config, it.type, it.statusId, statusId)) throw workflowBlocked(s, it.statusId, statusId, it.type);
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
		const prev = s.config.sprints;
		s.config.sprints = Object.fromEntries(s.sprints.map((x) => [x.id, { state: x.state, goal: x.goal ?? null, completedAt: x.completedAt ?? null, ...(prev[x.id]?.order != null ? { order: prev[x.id]!.order } : {}), ...(prev[x.id]?.hidden ? { hidden: true } : {}) }]));
		s.config.rev++;
	}

	/* ---------- routes ---------- */

	routes: Record<string, Handler> = {
		'POST /auth/logout': () => {
			this.signedIn = false;
			return null;
		},
		'DELETE /me': ({ body }) => {
			if (body?.confirm !== true) throw new MockError(400, 'invalid', 'confirm must be true');
			this.accountDeleted = true;
			this.signedIn = false;
			return null;
		},
		'GET /me': () => ({ user: clone(ME), scopes: ['repo', 'project', 'read:org'], orgs: [{ login: 'acme', avatarUrl: null, blocksApp: false }], access: this.chosenRepos ? { chosenRepos: true, installUrl: 'https://github.com/apps/example/installations/new' } : { chosenRepos: false, installUrl: null }, tickets: this.tickets }),
		'GET /auth/options': () => ({ chooseRepos: this.chosenRepos }),
		'GET /spaces': () => ({ spaces: [...this.spaces.values()].map((s) => clone(s.space)) }),
		'GET /repos': ({ query }) => ({
			repos: REPOS.filter((r) => (!query.owner || r.owner === query.owner) && (!query.q || r.name.includes(query.q))).map(clone)
		}),
		'POST /spaces': ({ body }) => {
			const key = String(body.key);
			if (body.repoIds.length > 10) throw new MockError(400, 'invalid', 'At most 10 repositories when creating a space');
			if ([...this.spaces.values()].some((s) => s.space.key.toUpperCase() === key.toUpperCase()))
				throw Object.assign(new MockError(409, 'conflict', `The key ${key} is already used by another space`), { details: { key } });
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
			const patch = clone(body.patch);
			// Like the Worker: automation.actor only changes through /automation/actor.
			if (patch.automation) patch.automation = { ...patch.automation, actor: s.config.automation.actor ?? null };
			s.config = { ...s.config, ...patch, rev: s.config.rev + 1 };
			// Like the Worker: a new name also renames the Project, whose title the space list shows.
			if (typeof patch.name === 'string' && patch.name.trim()) s.space.name = patch.name.trim();
			this.emit(s.space.id, { t: 'config', rev: s.config.rev, by: ME.login, at: nowIso() });
			return { config: clone(s.config) };
		},
		// Like the Worker: admins only, same owner as the Project, the default repo moves to the first when it is removed.
		'PUT /spaces/:sid/repos': ({ params, body }) => {
			const s = this.st(params.sid!);
			if (s.permission !== 'admin') throw new MockError(403, 'forbidden', "Only space admins can change the space's repositories");
			const ids: string[] = [...new Set<string>(body.repoIds)];
			const repos = ids.map((id) => REPOS.find((r) => r.id === id));
			if (repos.some((r) => !r)) throw new MockError(404, 'not_found', 'Some repositories were not found');
			const other = repos.filter((r) => r!.owner.toLowerCase() !== s.space.ownerLogin.toLowerCase());
			if (other.length) throw new MockError(400, 'invalid', `Only repositories owned by ${s.space.ownerLogin} can be linked to this space (not ${other.map((r) => r!.fullName).join(', ')})`);
			s.repos = repos.map((r) => clone(r!));
			if (!ids.includes(s.config.defaultRepo)) {
				s.config = { ...s.config, defaultRepo: ids[0]!, rev: s.config.rev + 1 };
				this.emit(s.space.id, { t: 'config', rev: s.config.rev, by: ME.login, at: nowIso() });
			}
			return { repos: clone(s.repos) };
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
			// REV-08, like the Worker: an existing priority must be kept or named in `deletes`, else 409.
			const kept = new Set(body.options.map((o: any) => o.id).filter(Boolean));
			const deletes = new Set<string>(body.deletes ?? []);
			if (s.priorities.some((p) => !kept.has(p.id) && !deletes.has(p.id)))
				throw Object.assign(new MockError(409, 'conflict', 'Priorities changed on GitHub; review and save again'), { details: { priorities: clone(s.priorities) } });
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
			// Like the Worker: config entries plus any `component:` label in use.
			const names = new Set(Object.keys(s.config.components));
			for (const it of s.items) for (const l of it.labels) if (l.name.startsWith('component:')) names.add(l.name.slice(10));
			return { components: [...names].sort().map((name) => ({ name, ...(s.config.components[name] ?? {}) })) };
		},
		'POST /spaces/:sid/components': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.admin(s);
			if (s.config.components[body.name]) throw new MockError(409, 'conflict', `Component ${body.name} exists`);
			s.config.components[body.name] = { lead: body.lead ?? null, defaultAssignee: body.defaultAssignee ?? null, description: body.description ?? null };
			if (!s.labels.some((l) => l.name === 'component:' + body.name)) s.labels.push({ name: 'component:' + body.name, color: '8f7ee7', description: null });
			s.config.rev++;
			this.emit(s.space.id, { t: 'config', rev: s.config.rev, by: ME.login, at: nowIso() });
			return { name: body.name, ...s.config.components[body.name] };
		},
		'PATCH /spaces/:sid/components': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.admin(s);
			const cur = s.config.components[body.name] ?? {};
			const next = {
				lead: body.lead !== undefined ? body.lead : (cur.lead ?? null),
				defaultAssignee: body.defaultAssignee !== undefined ? body.defaultAssignee : (cur.defaultAssignee ?? null),
				description: body.description !== undefined ? body.description : (cur.description ?? null)
			};
			const name = body.newName?.trim() || body.name;
			delete s.config.components[body.name];
			s.config.components[name] = next;
			if (name !== body.name) {
				const from = 'component:' + body.name;
				for (const l of s.labels) if (l.name === from) l.name = 'component:' + name;
				for (const it of s.items) for (const l of it.labels) if (l.name === from) l.name = 'component:' + name;
			}
			s.config.rev++;
			this.emit(s.space.id, { t: 'config', rev: s.config.rev, by: ME.login, at: nowIso() });
			return { name, ...next };
		},
		'DELETE /spaces/:sid/components': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.admin(s);
			const lab = 'component:' + body.name;
			delete s.config.components[body.name];
			s.labels = s.labels.filter((l) => l.name !== lab);
			for (const it of s.items) it.labels = it.labels.filter((l) => l.name !== lab);
			s.config.rev++;
			this.emit(s.space.id, { t: 'config', rev: s.config.rev, by: ME.login, at: nowIso() });
			return null;
		},
		'GET /spaces/:sid/versions': ({ params }) => ({ versions: clone(this.versions(this.st(params.sid!))) }),
		'POST /spaces/:sid/versions': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.write(s);
			const list = this.versions(s);
			if (list.some((v) => v.title === body.title)) throw new MockError(409, 'conflict', `Version ${body.title} exists`);
			const v: Version = { title: body.title, description: body.description ?? null, dueOn: body.dueOn ?? null, state: 'open', milestones: [] };
			list.push(v);
			return clone(v);
		},
		'PATCH /spaces/:sid/versions': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.write(s);
			const v = this.versions(s).find((x) => x.title === body.title);
			if (!v) throw new MockError(404, 'not_found', 'Version not found');
			if (body.newTitle && body.newTitle !== v.title) {
				if (this.versions(s).some((x) => x.title === body.newTitle)) throw new MockError(409, 'conflict', `Version ${body.newTitle} exists`);
				for (const it of s.items) if (it.milestone === v.title) it.milestone = body.newTitle;
				v.title = body.newTitle;
			}
			if (body.description !== undefined) v.description = body.description;
			if (body.dueOn !== undefined) v.dueOn = body.dueOn;
			if (body.state) v.state = body.state;
			this.emit(s.space.id, { t: 'items', ids: s.items.filter((it) => it.milestone === v.title).map((it) => it.id), by: ME.login, at: nowIso() });
			return clone(v);
		},
		'DELETE /spaces/:sid/versions': ({ params, body }) => {
			const s = this.st(params.sid!);
			this.write(s);
			const ids = s.items.filter((it) => it.milestone === body.title).map((it) => it.id);
			for (const it of s.items) if (it.milestone === body.title) it.milestone = null;
			s.versions = this.versions(s).filter((v) => v.title !== body.title);
			if (ids.length) this.emit(s.space.id, { t: 'items', ids, by: ME.login, at: nowIso() });
			return null;
		},
		'GET /spaces/:sid/members': ({ query }) => ({
			users: [...USERS.map((u) => ({ ...u, assignable: true })), MENTION_ONLY].filter((u) => !query.q || u.login.includes(query.q.toLowerCase()) || (u.name ?? '').toLowerCase().includes(query.q.toLowerCase())).map(clone)
		}),

		/* items */
		'GET /spaces/:sid/items': ({ params, query }) => {
			const s = this.st(params.sid!);
			if (query.ids) {
				// REV-13: only these items (positions -1, ids not in the space left out), like the Worker.
				const want = new Set(query.ids.split(','));
				this.idCalls++;
				return { items: s.items.filter((x) => want.has(x.id)).map((x) => this.toItem(s, x)), cursor: null };
			}
			this.listCalls++;
			return { items: [...s.items].sort((a, b) => a.position - b.position).map((x) => this.toItem(s, x, true)), cursor: null };
		},
		'GET /spaces/:sid/changes': ({ params, query }) => {
			const s = this.st(params.sid!);
			this.changesCalls++;
			const since = Date.parse(query.since!);
			const full = this.changesFull;
			this.changesFull = false;
			this.flushGithub(params.sid!);
			return { ids: full ? [] : s.items.filter((x) => Date.parse(x.updatedAt) > since).map((x) => x.id), full, now: nowIso() };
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
			// Like the Worker: no priority in the request means the space's default priority, when set.
			const defPrio = s.config.defaultPriority;
			if (defPrio && !(body.fields ?? []).some((w: any) => w.field === 'priority') && s.priorities.some((p) => p.id === defPrio)) it.priorityId = defPrio;
			if (body.assignees) this.setAssignees(it, body.assignees);
			if (body.labels) this.setLabels(s, it, body.labels);
			if (body.afterItemId !== undefined) this.rank(s, it, body.afterItemId);
			this.touch(s, it);
			// Like the Worker: the hint names the parent too (its sub-issue count changed).
			if (it.parentId) this.emit(s.space.id, { t: 'items', ids: [it.id, it.parentId], by: ME.login, at: it.updatedAt });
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
			this.batchNotify.push(typeof body.notify === 'boolean' ? body.notify : null);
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
			const conflictMsg = sprintMetaPatch(s, sp, body);
			if (conflictMsg) throw new MockError(409, 'conflict', conflictMsg);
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
			if (!s.config.boards[0]?.parallelSprints && s.sprints.some((x) => x.state === 'active')) throw new MockError(409, 'conflict', 'Another sprint is already active. Complete it first.');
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
			// REV-02: with `completeChunk` set, answer like a Worker whose scan is not finished: a chunk of the
			// open items, a cursor, and the sprint still active, until the last chunk.
			if (this.completeChunk && open.length > this.completeChunk) {
				this.completeCalls.push({ destination: body.destination, cursor: body.cursor ?? null });
				return { openItemIds: open.slice(0, this.completeChunk), target, sprint: clone(sp), cursor: `c${this.completeCalls.length}` };
			}
			this.completeCalls.push({ destination: body.destination, cursor: body.cursor ?? null });
			sp.state = 'closed';
			sp.completedAt = nowIso();
			this.syncSprintConfig(s);
			this.emit(s.space.id, { t: 'sprints', by: ME.login, at: nowIso() });
			return { openItemIds: open, target, sprint: clone(sp) };
		},

		/* search, filters, notifications */
		'GET /search': ({ query }) => {
			const raw = (query.q ?? '').trim();
			const q = raw.toLowerCase();
			// Query syntax goes through the shared query language (as the Worker post-filters); plain words match title or key.
			// Like the Worker's parseSearch: operators or upper-case keywords are surely a query; lower-case keywords
			// only when the text parses ("type in (Bug, Task)" is a query, "crash in login page" is words).
			const sure = /[=~<>]|!=|\b(AND|OR|NOT|IN|IS|ORDER\s+BY)\b/.test(raw);
			const isQuery = sure || (/\b(and|or|not|in|is|was|changed|order\s+by)\b/i.test(raw) && parseQuery(raw).ok);
			const results: { spaceId: string; spaceKey: string; item: Item }[] = [];
			const all: { s: SpaceState; it: Item }[] = [];
			for (const s of this.spaces.values()) for (const it of s.items) all.push({ s, it: { ...this.toItem(s, it, true), createdAt: it.createdAt, author: it.author } as Item });
			if (isQuery) {
				const parsed = parseQuery(raw);
				if (!parsed.ok) throw Object.assign(new MockError(400, 'invalid_query', parsed.error.message), { details: { start: parsed.error.start, end: parsed.error.end } });
				const details = [...this.spaces.keys()].map((sid) => this.routes['GET /spaces/:sid']({ params: { sid }, query: {}, body: {} }) as SpaceDetail);
				const versions = [...this.spaces.values()].flatMap((s) => this.versions(s).map((v) => ({ ...v, spaceKey: s.space.key })));
				const cq = compileQuery(raw, { space: details, me: ME.login, versions, itemsById: new Map(all.map((x) => [x.it.id, x.it])) });
				if (!cq.ok) throw Object.assign(new MockError(400, 'invalid_query', cq.error.message), { details: { start: cq.error.start, end: cq.error.end } });
				const hits = all.filter((x) => cq.filter(x.it));
				if (cq.compare) hits.sort((a, b) => cq.compare!(a.it, b.it));
				for (const x of hits) results.push({ spaceId: x.s.space.id, spaceKey: x.s.space.key, item: this.toItem(x.s, x.s.items.find((m) => m.id === x.it.id)!, true) });
			} else {
				for (const { s, it } of all)
					if (!q || it.title.toLowerCase().includes(q) || it.key.toLowerCase() === q || it.key.toLowerCase().includes(q))
						results.push({ spaceId: s.space.id, spaceKey: s.space.key, item: this.toItem(s, s.items.find((m) => m.id === it.id)!, true) });
			}
			return { results: results.slice(0, 50), cursor: null, partial: false };
		},
		'GET /filters': () => ({ filters: clone(this.filters) }),
		'POST /filters': ({ body }) => {
			if (this.filters.some((f) => f.name.toLowerCase() === body.name.toLowerCase())) throw new MockError(409, 'conflict', 'You already have a filter with that name');
			const f = { id: nid('F'), name: body.name, query: body.query, spaceId: body.spaceId ?? null, starred: body.starred !== false };
			this.filters.push(f);
			return clone(f);
		},
		'PATCH /filters': ({ body }) => {
			const f = this.filters.find((x) => x.id === body.id);
			if (!f) throw new MockError(404, 'not_found', 'Filter not found');
			if (body.name !== undefined && this.filters.some((x) => x.id !== f.id && x.name.toLowerCase() === body.name.toLowerCase())) throw new MockError(409, 'conflict', 'You already have a filter with that name');
			for (const k of ['name', 'query', 'spaceId', 'starred'] as const) if (body[k] !== undefined) (f as Record<string, unknown>)[k] = body[k];
			return clone(f);
		},
		'DELETE /filters': ({ body }) => {
			this.filters = this.filters.filter((x) => x.id !== body.id);
			return null;
		},
		...this.notes.routes()
	};
}
