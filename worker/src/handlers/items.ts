import { DOCS } from '../gql-docs';
import type { FieldWrite } from '@boardapp/shared/api';
import { componentAssignee } from '@boardapp/shared/componentLead';
import { missingRequiredFields, requiredMessage } from '@boardapp/shared/fieldRules';
import { stripCover } from '@boardapp/shared/cover';
import type { Comment, Item, StatusCategory } from '@boardapp/shared/domain';
import type { Context } from 'hono';
import { gh, hint, itemsHint, mapLimit } from '../ctx';
import type { AppEnv, Session } from '../env';
import { HttpError, invalid, notFound } from '../errors';
import { GitHubError } from '../github';
import { addClose, addFieldWrite, addLink, addPosition, addReopen, addSubIssue, MutationBuilder, type LinkMutation } from '../gql';
import { implement } from '../routes';
import {
	categoryOf,
	fetchItem,
	getSpaceRow,
	loadSpace,
	projectItemOf,
	requireIssue,
	requireProjectItem,
	priorities,
	statuses,
	toItem,
	toRef,
	repoParts,
	type GhIssue,
	type GhValues,
	type RepoRow,
	type SpaceCtx
} from '../space';
import { scanPages } from './items-scan';
import { historyEvents, type HistoryNode } from '../history';
import { boardFieldChange, readFieldChanges, recordChanges, recordFieldChanges, type FieldChange } from '../field-history';
import { importRepoIssues } from '../import';
import { isTypeLabel, typeWrite } from '../workTypes';
import { applyMovePlan, assertTransition } from '../workflowGuard';
import { notifyAssignees, notifyBatch, notifyComment, notifyCreated, notifyDescription, notifyField } from '../notify-hooks';

// 1,000 items per request: under the 50-subrequest limit, and keeps JSON parsing within the free plan's CPU budget.
const MAX_PAGES_PER_REQUEST = 10;

/* ---------- list ---------- */

implement('GET /spaces/:sid/items', async (c, { params, query, session }) => {
	// `ids`: only these issues, read with the space in ONE GitHub call (REV-13: live hints refetch
	// the hinted items instead of the whole list). Ids that are not items of the space are left out.
	const ids = query.ids ? [...new Set(query.ids.split(',').map((x) => x.trim()).filter(Boolean))] : [];
	if (ids.length) {
		if (ids.length > 100) throw invalid('At most 100 ids at once');
		const s = await loadSpace(c, session, params.sid, ids);
		const items: Item[] = [];
		for (const id of ids) {
			const issue = s.issues[id];
			const pi = issue ? projectItemOf(s, issue) : null;
			if (issue && pi && !pi.isArchived) items.push(toItem(s.config, s.keyRepos, issue, pi));
		}
		return { items: await markWatching(c, session, params.sid, items), cursor: null };
	}
	const s = await loadSpace(c, session, params.sid);
	const { items, cursor } = await scanPages(s, MAX_PAGES_PER_REQUEST, query.cursor);
	const list = items.map((it) => toItem(s.config, s.keyRepos, it.issue, it.values, it.position));
	// First page only: add repo issues missing from the Project (import.ts). New items are appended
	// when this page is the whole listing; otherwise they arrive on a later page (and by the hint).
	if (!query.cursor) {
		const next = items.length ? items[items.length - 1]!.position + 1 : 0;
		const imported = await importRepoIssues(c, session, s, items.map((it) => it.issue.id), cursor ? -1 : next);
		if (!cursor) list.push(...imported.items);
	}
	return { items: await markWatching(c, session, params.sid, list), cursor };
});

/** Set each item's `watching` flag for the viewer from the D1 watches table (one query per call). */
export async function markWatching(c: Context<AppEnv>, session: Session, sid: string, items: Item[]): Promise<Item[]> {
	if (!items.length) return items;
	const rows = await c.env.DB.prepare('select issue_node_id as id from watches where user_id = ?1 and space_id = ?2')
		.bind(session.user.id, sid)
		.all<{ id: string }>();
	const watched = new Set((rows.results ?? []).map((r) => r.id));
	for (const it of items) it.watching = watched.has(it.id);
	return items;
}

/* ---------- field writes with the done rule ---------- */

/**
 * The status rule: moving into a done-category status closes the issue FIRST, then sets the
 * status (GitHub's built-in workflow may set "Done" on close; our explicit value is written last).
 * Moving out of done reopens the issue first.
 */
export function stateChangeFor(s: SpaceCtx, issue: GhIssue, w: FieldWrite): 'close' | 'reopen' | null {
	if (w.field !== 'status' || w.value === null) return null;
	const want = wantedState(s, w.value);
	if (want === issue.state) return null;
	return want === 'CLOSED' ? 'close' : 'reopen';
}

/** The issue state a status asks for, from the TARGET status category only: done means CLOSED, anything else OPEN. */
export function wantedState(s: SpaceCtx, statusId: string): 'OPEN' | 'CLOSED' {
	const cat: StatusCategory | null = categoryOf(s, statusId);
	if (!cat) throw invalid(`Unknown status ${statusId}`);
	return cat === 'done' ? 'CLOSED' : 'OPEN';
}

/**
 * Self-healing done rule after a status write. The close or reopen above is decided from the issue
 * state read just before the write, and GitHub can serve that read stale for a second or two after a
 * close or reopen (a quick Done > In Progress left the issue closed). So after every status write the
 * issue is read back: when its state still differs from the wanted one, the close or reopen is sent
 * now, followed by the status once more (GitHub's built-in workflow may have changed it). When no
 * fix is needed but a state change was sent, the status is re-asserted as before (reassertStatus).
 */
export async function settleStatus(s: SpaceCtx, iid: string, wanted: string, sent: boolean): Promise<Item> {
	const item = await fetchItem(s, iid);
	const want = wantedState(s, wanted);
	if (item.state === want) {
		if (!sent || item.statusId === wanted) return item;
		const mb = new MutationBuilder();
		addFieldWrite(mb, 'set', s.config, s.project.id, item.projectItemId, { field: 'status', value: wanted });
		await s.github.graphql(mb.build('ResetStatus'), mb.vars);
		return { ...item, statusId: wanted };
	}
	const mb = new MutationBuilder();
	if (want === 'CLOSED') addClose(mb, 'state', item.id, 'COMPLETED');
	else addReopen(mb, 'state', item.id);
	addFieldWrite(mb, 'set', s.config, s.project.id, item.projectItemId, { field: 'status', value: wanted });
	await s.github.graphql(mb.build(want === 'CLOSED' ? 'FixClose' : 'FixReopen'), mb.vars);
	return { ...item, statusId: wanted, state: want, stateReason: want === 'CLOSED' ? 'COMPLETED' : null };
}

export interface StatusWrite {
	issueId: string;
	projectItemId: string;
	status: string;
	/** A close or reopen went out with the write (its status is re-asserted). */
	sent: boolean;
}

/**
 * settleStatus for many writes (/batch, status-delete moves): ONE read of the issue states, then ONE
 * aliased mutation with the missing closes or reopens and the status re-asserts. Best effort: a failed
 * read still re-asserts the statuses whose state change was sent. Returns the issue ids it fixed.
 */
export async function settleStates(s: SpaceCtx, writes: StatusWrite[], name = 'BatchResetStatus'): Promise<string[]> {
	const last = new Map<string, StatusWrite>();
	for (const w of writes) last.set(w.issueId, w); // the last write of an issue wins
	if (!last.size) return [];
	const now = new Map<string, 'OPEN' | 'CLOSED'>();
	try {
		const d = await s.github.graphql<{ nodes: ({ id?: string; state?: 'OPEN' | 'CLOSED' } | null)[] }>(DOCS.IssueStates, { ids: [...last.keys()] }, { allowPartial: true });
		for (const n of d?.nodes ?? []) if (n?.id && n.state) now.set(n.id, n.state);
	} catch {
		/* no read-back: only the re-asserts below */
	}
	const mb = new MutationBuilder();
	const fixed: string[] = [];
	[...last.values()].forEach((w, i) => {
		const want = wantedState(s, w.status);
		const cur = now.get(w.issueId);
		const fix = cur !== undefined && cur !== want;
		if (fix) {
			if (want === 'CLOSED') addClose(mb, `c${i}`, w.issueId, 'COMPLETED');
			else addReopen(mb, `c${i}`, w.issueId);
			fixed.push(w.issueId);
		}
		if (fix || w.sent) addFieldWrite(mb, `s${i}`, s.config, s.project.id, w.projectItemId, { field: 'status', value: w.status });
	});
	if (mb.size) await s.github.graphql(mb.build(name), mb.vars, { allowPartial: true });
	return fixed;
}

/**
 * Returns the state change it made, so callers can re-assert the status afterwards.
 * The close (or reopen) and the field write go in ONE aliased mutation, executed in order by
 * GitHub (REV-18). If it fails after the state change went through, the state is put back, so a
 * failed move never leaves a closed issue in a to-do column (or the reverse).
 */
export async function writeField(s: SpaceCtx, issue: GhIssue, pi: GhValues, w: FieldWrite): Promise<'close' | 'reopen' | null> {
	const change = stateChangeFor(s, issue, w);
	const mb = new MutationBuilder();
	if (change === 'close') addClose(mb, 'state', issue.id, 'COMPLETED');
	else if (change === 'reopen') addReopen(mb, 'state', issue.id);
	addFieldWrite(mb, 'set', s.config, s.project.id, pi.id, w);
	try {
		await s.github.graphql(mb.build(change === 'close' ? 'CloseAndSet' : change === 'reopen' ? 'ReopenAndSet' : 'SetField'), mb.vars);
	} catch (e) {
		if (change) await undoStateChange(s, issue);
		throw e;
	}
	return change;
}

/** Best effort: when the issue's state no longer matches `before.state`, change it back. */
async function undoStateChange(s: SpaceCtx, before: GhIssue): Promise<void> {
	try {
		const d = await s.github.graphql<{ node: { state?: 'OPEN' | 'CLOSED' } | null }>(DOCS.IssueState, { id: before.id }, { allowPartial: true });
		const now = d.node?.state;
		if (!now || now === before.state) return;
		const mb = new MutationBuilder();
		if (before.state === 'OPEN') addReopen(mb, 'undo', before.id);
		else addClose(mb, 'undo', before.id, before.stateReason === 'NOT_PLANNED' ? 'NOT_PLANNED' : 'COMPLETED');
		await s.github.graphql(mb.build(before.state === 'OPEN' ? 'UndoClose' : 'UndoReopen'), mb.vars);
	} catch {
		/* the caller reports the original error; the next refetch shows the real state */
	}
}

/**
 * GitHub's built-in Project workflows ("Item closed" sets Done, "Item reopened" sets a to-do status)
 * cannot be disabled through the API: the schema only lists them (`ProjectV2.workflows`, read-only
 * `enabled`) and offers `deleteProjectV2Workflow`, nothing to turn one off. They run asynchronously
 * after a close or reopen, so after such a change we read the item back and, when its status is not
 * the one we wrote, write it once more. A workflow that lands after this read-back still wins
 * (remaining race; the next live hint or poll shows it and the user can move the card again).
 */
export async function reassertStatus(s: SpaceCtx, iid: string, wanted: string | null): Promise<Item> {
	const item = await fetchItem(s, iid);
	if (!wanted || item.statusId === wanted) return item;
	const mb = new MutationBuilder();
	addFieldWrite(mb, 'set', s.config, s.project.id, item.projectItemId, { field: 'status', value: wanted });
	await s.github.graphql(mb.build('ResetStatus'), mb.vars);
	return { ...item, statusId: wanted };
}

implement('PATCH /items/:iid/fields', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	const issue = requireIssue(s, params.iid);
	const pi = requireProjectItem(s, issue);
	const { sid: _sid, transition, ...w } = body;
	const fw = w as FieldWrite;
	const plan = fw.field === 'status' ? assertTransition(s, issue, pi, fw.value as string | null, { login: session.user.login, input: transition }) : null;
	const before = toItem(s.config, s.keyRepos, issue, pi);
	const change = await writeField(s, issue, pi, fw);
	await recordFieldChanges(c.env, s.row.id, params.iid, session, [boardFieldChange(s, before, fw)]);
	await applyMovePlan(s, issue, plan);
	const item = fw.field === 'status' && fw.value ? await settleStatus(s, params.iid, fw.value as string, !!change) : await fetchItem(s, params.iid);
	itemsHint(c, s.row.id, session, [params.iid]);
	notifyField(c, s, params.iid, w as FieldWrite);
	return item;
});

/** Index of a Project item in the order GitHub returns after a position change, or -1 (not in the first 100). */
export function positionFrom(payload: unknown, projectItemId: string): number {
	const nodes = (payload as { items?: { nodes?: { id: string }[] } } | null | undefined)?.items?.nodes;
	return nodes ? nodes.findIndex((n) => n.id === projectItemId) : -1;
}

/* ---------- create ---------- */

export const reqMarker = (id: string) => `<!-- boardapp:req:${id} -->`;

interface RestIssue {
	node_id: string;
	number: number;
	body: string | null;
}

const ADD_TO_PROJECT = DOCS.AddToProject;

implement('POST /spaces/:sid/items', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	// "Set default" on the Priorities screen: items created without a priority get the space's default.
	const def = s.config.defaultPriority;
	if (def && !body.fields.some((f) => f.field === 'priority') && priorities(s).some((p) => p.id === def)) body.fields = [...body.fields, { field: 'priority', value: def }];
	// No assignee given: the lead of the item's component (Components screen) gets it.
	if (!body.assignees?.length) {
		const lead = componentAssignee(s.config.components, body.labels);
		if (lead) body.assignees = [lead];
	}
	// Required fields of the work type's layout (Fields settings): refuse before anything is written.
	const missing = missingRequiredFields(s.config, body.type, body);
	if (missing.length) throw new HttpError(400, 'required_fields', `${requiredMessage(missing, body.type)}.`, undefined, { required: missing });
	const repo = s.repos.find((r) => r.repo_node_id === body.repo);
	if (!repo) throw invalid('That repository is not linked to the space');
	const marker = reqMarker(body.clientRequestId);

	// A retry finds the first attempt by its hidden marker (recent issues by this user, no search-index lag).
	const recent = await s.github.rest<RestIssue[]>(
		'GET',
		`/repos/${repo.repo_full_name}/issues?creator=${encodeURIComponent(session.user.login)}&state=all&sort=created&direction=desc&per_page=30`
	);
	let issueId = recent.find((i) => i.body?.includes(marker))?.node_id;
	// A retry after a lost response (REV-26): the first attempt may already have run the follow-up
	// mutation (sub-issue link, fields), so its "already done" errors are ignored this time.
	const retried = !!issueId;

	if (!issueId) {
		const labels = [...(body.labels ?? [])];
		const payload: Record<string, unknown> = { title: body.title, body: `${body.body}\n\n${marker}`.trimStart(), assignees: body.assignees, labels };
		if (body.type) {
			// Hybrid work types: the native type when the owner has it, else the `type:` label (workTypes.ts).
			const w = await typeWrite(s, repo.repo_full_name, body.type, null);
			labels.splice(0, labels.length, ...labels.filter((l) => !isTypeLabel(l)));
			if (w.native) payload.type = w.native;
			if (w.addLabel) labels.push(w.addLabel);
		}
		let created: RestIssue;
		try {
			created = await s.github.rest<RestIssue>('POST', `/repos/${repo.repo_full_name}/issues`, payload);
		} catch (e) {
			// The owner has no such native issue type: fall back to the type label.
			if (!(e instanceof GitHubError && e.status === 422 && payload.type)) throw e;
			delete payload.type;
			payload.labels = [...labels, `type:${body.type!.toLowerCase()}`];
			created = await s.github.rest<RestIssue>('POST', `/repos/${repo.repo_full_name}/issues`, payload);
		}
		issueId = created.node_id;
	}

	const added = await s.github.graphql<{ addProjectV2ItemById: { item: { id: string } } }>(ADD_TO_PROJECT, { pid: s.project.id, cid: issueId });
	const itemId = added.addProjectV2ItemById.item.id;

	const mb = new MutationBuilder();
	const status = body.fields.find((f) => f.field === 'status');
	const closes = !!status?.value && categoryOf(s, status.value) === 'done';
	if (closes) addClose(mb, 'close', issueId, 'COMPLETED');
	body.fields.forEach((w, i) => addFieldWrite(mb, `f${i}`, s.config, s.project.id, itemId, w));
	if (body.parentId) addSubIssue(mb, 'parent', body.parentId, issueId);
	if (body.afterItemId !== undefined) addPosition(mb, 'pos', s.project.id, itemId, body.afterItemId ?? null, true);
	let position = -1;
	if (mb.size) {
		const d = await s.github.graphql<{ pos?: unknown }>(mb.build('CreateItemFields'), mb.vars, { allowPartial: retried });
		position = positionFrom(d?.pos, itemId);
	}

	const item = closes ? await reassertStatus(s, issueId, status!.value as string) : await fetchItem(s, issueId);
	item.position = position;
	itemsHint(c, s.row.id, session, body.parentId ? [issueId, body.parentId] : [issueId]);
	notifyCreated(c, session, s, issueId, body.assignees ?? [], body.body ?? '', body.parentId);
	return item;
});

/* ---------- detail and edit ---------- */

const DETAIL_Q = DOCS.ItemDetail;

/** Fallback when the newer fields (dependencies, status-change events) are refused by the schema. */
const DETAIL_MIN_Q = DOCS.ItemDetailMin;

async function readDetail(github: SpaceCtx['github'], id: string): Promise<Detail | null> {
	try {
		return (await github.graphql<{ node: Detail | null }>(DETAIL_Q, { id })).node;
	} catch (e) {
		if (!(e instanceof GitHubError) || (e.status !== 502 && e.status !== 422)) throw e;
		const n = (await github.graphql<{ node: Detail | null }>(DETAIL_MIN_Q, { id })).node;
		return n ? { ...n, blockedBy: { nodes: [] }, blocking: { nodes: [] } } : null;
	}
}

type Ref = Parameters<typeof toRef>[2];
interface Detail {
	body: string;
	bodyHTML: string;
	createdAt: string;
	url: string;
	viewerCanUpdate: boolean;
	author: { login: string; avatarUrl: string | null } | null;
	parent: Ref | null;
	subIssues: { nodes: Ref[] };
	blockedBy: { nodes: Ref[] };
	blocking: { nodes: Ref[] };
	timelineItems: {
		nodes: {
			__typename: string;
			source?: (Ref & { __typename: string }) | null;
			createdAt?: string;
			actor?: { login: string; avatarUrl: string | null } | null;
			previousStatus?: string | null;
			status?: string | null;
			project?: { id: string } | null;
		}[];
	};
	/** Other History events (missing from the fallback query). */
	events?: { nodes: (HistoryNode | null)[] };
}

implement('GET /items/:iid', (c, { params, query, session }) => itemDetail(c, session, query.sid, params.iid));

implement('GET /spaces/:sid/items/by-number/:n', async (c, { params, query, session }) => {
	const { repos } = await getSpaceRow(c, params.sid);
	const want = query.repo?.toLowerCase();
	const lookup = async (r: RepoRow) => {
		const { owner, name } = repoParts(r.repo_full_name);
		const d = await gh(session).graphql<{ repository: { issue: { id: string } | null } | null }>(DOCS.IssueIdByNumber, { owner, name, n: params.n }, { allowPartial: true });
		return d?.repository?.issue?.id ?? null;
	};
	if (want || repos.length < 2) {
		const repo = want
			? repos.find((r) => r.repo_node_id.toLowerCase() === want || r.repo_full_name.toLowerCase() === want || repoParts(r.repo_full_name).name.toLowerCase() === want)
			: repos[0];
		if (!repo) throw notFound('No such repository in this space');
		const iid = await lookup(repo);
		if (!iid) throw notFound('Item not found');
		return itemDetail(c, session, params.sid, iid);
	}
	// Without a repo segment the number belongs to the space's default repo (REV-17), which only the space config
	// (GitHub README) knows. Look the number up in every linked repo at once and read the space once with the hits,
	// instead of reading the space twice (found slow on real GitHub: 4 to 7 s per item with two repos).
	const found = await mapLimit(repos, 6, async (r) => ({ r, iid: await lookup(r) }));
	const hits = found.filter((x): x is { r: RepoRow; iid: string } => !!x.iid);
	if (!hits.length) throw notFound('Item not found');
	const s = await loadSpace(c, session, params.sid, hits.map((x) => x.iid));
	// The default repo, or the first linked one when the config names a repo that is no longer linked.
	const defaultId = repos.some((r) => r.repo_node_id === s.config.defaultRepo) ? s.config.defaultRepo : repos[0]!.repo_node_id;
	const pick = hits.find((x) => x.r.repo_node_id === defaultId);
	if (!pick) throw notFound('Item not found');
	return itemDetail(c, session, params.sid, pick.iid, s);
});

/** One item with its detail. `pre`: a space already read with this item among its issues (saves a GitHub call). */
async function itemDetail(c: Context<AppEnv>, session: Session, sid: string, iid: string, pre?: SpaceCtx) {
	const params = { iid };
	// The space (with the issue's Project values) and the issue detail are independent reads: run them together.
	const [s, det, watch, fieldEvents] = await Promise.all([
		pre ?? loadSpace(c, session, sid, [params.iid]),
		readDetail(gh(session), params.iid),
		c.env.DB.prepare('select 1 as w from watches where user_id = ?1 and issue_node_id = ?2').bind(session.user.id, params.iid).first(),
		// Project field changes the app recorded (migration 0015); shown only after the item checks below pass.
		readFieldChanges(c.env, sid, params.iid)
	]);
	const issue = requireIssue(s, params.iid);
	const pi = requireProjectItem(s, issue);
	if (!det) throw notFound('Item not found');
	const ref = (r: Ref) => toRef(s.config, s.keyRepos, r);
	const statusName = new Map(statuses(s).map((o) => [o.name, o.id]));
	return {
		...toItem(s.config, s.keyRepos, issue, pi),
		body: det.body.replace(/\n*<!-- boardapp:req:[^>]*-->\s*$/, ''),
		bodyHTML: det.bodyHTML,
		author: det.author ? { login: det.author.login, avatarUrl: det.author.avatarUrl } : null,
		createdAt: det.createdAt,
		url: det.url,
		parent: det.parent ? ref(det.parent) : null,
		children: det.subIssues.nodes.map(ref),
		blockedBy: det.blockedBy.nodes.map(ref),
		blocking: det.blocking.nodes.map(ref),
		relatedRefs: det.timelineItems.nodes.filter((n) => n.__typename === 'CrossReferencedEvent' && n.source?.__typename === 'Issue').map((n) => ref(n.source!)),
		timeline: det.timelineItems.nodes
			.filter((n) => n.__typename === 'ProjectV2ItemStatusChangedEvent' && (!n.project || n.project.id === s.project.id))
			.map((n) => ({
				at: n.createdAt!,
				actor: n.actor ? { login: n.actor.login, avatarUrl: n.actor.avatarUrl } : null,
				// GitHub gives status names; map to our option ids where they still exist.
				from: n.previousStatus ? (statusName.get(n.previousStatus) ?? n.previousStatus) : null,
				to: n.status ? (statusName.get(n.status) ?? n.status) : null
			})),
		events: [...historyEvents(det.events?.nodes, (p) => ref(p as Ref).key), ...fieldEvents].sort((a, b) => a.at.localeCompare(b.at)),
		viewerCanUpdate: det.viewerCanUpdate,
		watching: !!watch
	};
}

implement('PATCH /items/:iid', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	const issue = requireIssue(s, params.iid);
	const path = `/repos/${issue.repository.nameWithOwner}/issues/${issue.number}`;
	const patch: Record<string, unknown> = {};
	if (body.title !== undefined) patch.title = body.title;
	let prevBody: string | null = null;
	if (body.body !== undefined) {
		prevBody = (await s.github.rest<{ body: string | null }>('GET', path)).body ?? '';
		const m = /<!-- boardapp:req:[^>]*-->/.exec(prevBody);
		// An old card cover marker (covers now live in the space settings) is removed, so nothing stale stays.
		const text = stripCover(body.body);
		patch.body = m ? `${text}\n\n${m[0]}` : text;
	}
	if (body.assignees !== undefined) patch.assignees = body.assignees;
	let labels = body.labels;
	/** Label-mode type change without a full label list: add and remove only `type:` labels (REV-27). */
	let typeLabels: { add: string | null; remove: string[] } | null = null;
	if (body.type !== undefined) {
		// Hybrid work types: set the native type or swap the `type:` label, keeping other labels.
		const w = await typeWrite(s, issue.repository.nameWithOwner, body.type, issue.issueType?.name ?? null);
		if (w.native !== undefined) patch.type = w.native;
		const add = w.addLabel;
		if (labels !== undefined) {
			labels = labels.filter((l) => !isTypeLabel(l));
			if (add) labels.push(add);
		} else typeLabels = { add, remove: issue.labels.nodes.map((l) => l.name).filter((l) => isTypeLabel(l) && l.toLowerCase() !== add) };
	}
	if (labels !== undefined) patch.labels = labels;
	if (typeLabels) {
		for (const l of typeLabels.remove)
			await s.github.rest('DELETE', `${path}/labels/${encodeURIComponent(l)}`).catch((e) => {
				if (!(e instanceof GitHubError && e.status === 404)) throw e;
			});
		if (typeLabels.add) await s.github.rest('POST', `${path}/labels`, { labels: [typeLabels.add] });
	}
	if (body.milestone !== undefined) {
		if (body.milestone === null) patch.milestone = null;
		else {
			const ms = await s.github.rest<{ number: number; title: string }[]>('GET', `/repos/${issue.repository.nameWithOwner}/milestones?state=all&per_page=100`);
			const m = ms.find((x) => x.title === body.milestone);
			if (!m) throw invalid(`No version "${body.milestone}" in ${issue.repository.nameWithOwner}`);
			patch.milestone = m.number;
		}
	}
	if (Object.keys(patch).length) await s.github.rest('PATCH', path, patch);
	const item = await fetchItem(s, params.iid);
	itemsHint(c, s.row.id, session, [params.iid]);
	// Notices name the space and the item's key in it: only for an issue that is in this space.
	if (projectItemOf(s, issue)) {
		if (body.assignees !== undefined) notifyAssignees(c, session, s, params.iid, issue.assignees.nodes.map((a) => a.login), body.assignees);
		if (body.body !== undefined) notifyDescription(c, session, s, params.iid, prevBody, body.body);
	}
	return item;
});

/* ---------- rank ---------- */

const isProjectItemId = (id: string) => id.startsWith('PVTI_');

implement('POST /items/:iid/rank', async (c, { params, body, session }) => {
	const after = body.afterItemId;
	const s = await loadSpace(c, session, body.sid, after && !isProjectItemId(after) ? [params.iid, after] : [params.iid]);
	const issue = requireIssue(s, params.iid);
	const pi = requireProjectItem(s, issue);
	let afterId: string | null = null;
	if (after) afterId = isProjectItemId(after) ? after : requireProjectItem(s, requireIssue(s, after)).id;
	const plan = assertTransition(s, issue, pi, body.statusOptionId, { login: session.user.login, input: body.transition });
	const change = body.statusOptionId ? await writeField(s, issue, pi, { field: 'status', value: body.statusOptionId }) : null;
	await applyMovePlan(s, issue, plan);
	const mb = new MutationBuilder();
	addPosition(mb, 'pos', s.project.id, pi.id, afterId, true);
	const d = await s.github.graphql<{ pos?: unknown }>(mb.build('Rank'), mb.vars);
	const item = body.statusOptionId ? await settleStatus(s, params.iid, body.statusOptionId, !!change) : await fetchItem(s, params.iid);
	item.position = positionFrom(d?.pos, pi.id);
	itemsHint(c, s.row.id, session, [params.iid]);
	return item;
});

/* ---------- links ---------- */

/**
 * Ids (of `ids`) that GitHub shows the caller as items of this space (REV-19): hints go only to
 * rooms whose space really holds the item, so a client cannot make another space's boards refetch.
 */
export async function idsInSpace(c: Context<AppEnv>, session: Session, sid: string | undefined, ids: (string | undefined)[]): Promise<string[]> {
	const want = [...new Set(ids.filter((x): x is string => !!x))];
	if (!sid || !want.length) return [];
	try {
		const s = await loadSpace(c, session, sid, want);
		return want.filter((id) => {
			const issue = s.issues[id];
			return !!issue && !!projectItemOf(s, issue);
		});
	} catch {
		return [];
	}
}

async function simpleMutation(c: Context<AppEnv>, session: Session, sid: string, name: string, field: LinkMutation, input: Record<string, string>, hintIds: string[]) {
	await getSpaceRow(c, sid); // the space must exist (hints go to its room)
	const mb = new MutationBuilder();
	addLink(mb, 'r', field, input);
	await gh(session).graphql(mb.build(name), mb.vars);
	itemsHint(c, sid, session, await idsInSpace(c, session, sid, hintIds));
	return { ok: true as const };
}

implement('POST /items/:iid/children', (c, { params, body, session }) =>
	simpleMutation(c, session, body.sid, 'AddChild', 'addSubIssue', { issueId: params.iid, subIssueId: body.childId }, [params.iid, body.childId])
);
implement('DELETE /items/:iid/children/:cid', (c, { params, query, session }) =>
	simpleMutation(c, session, query.sid, 'RemoveChild', 'removeSubIssue', { issueId: params.iid, subIssueId: params.cid }, [params.iid, params.cid])
);
implement('POST /items/:iid/blocked-by', (c, { params, body, session }) =>
	simpleMutation(c, session, body.sid, 'AddBlockedBy', 'addBlockedBy', { issueId: params.iid, blockingIssueId: body.issueId }, [params.iid, body.issueId])
);
implement('DELETE /items/:iid/blocked-by', (c, { params, body, session }) =>
	simpleMutation(c, session, body.sid, 'RemoveBlockedBy', 'removeBlockedBy', { issueId: params.iid, blockingIssueId: body.issueId }, [params.iid, body.issueId])
);

implement('POST /items/:iid/relates', async (c, { params, body, session }) => {
	await getSpaceRow(c, body.sid);
	const github = gh(session);
	// Native "relates to" link (GraphQL addRelatesTo, REST .../relates_to). Older GitHub: fall back to a mention comment.
	try {
		await github.graphql(DOCS.AddRelatesTo, { id: params.iid, other: body.issueId });
		itemsHint(c, body.sid, session, [params.iid, body.issueId]);
		return { ok: true as const };
	} catch (e) {
		if (!(e instanceof GitHubError) || (e.status !== 502 && e.status !== 422)) throw e;
	}
	const d = await github.graphql<{ node: { url: string } | null }>(DOCS.IssueUrl, { id: body.issueId });
	if (!d.node?.url) throw notFound('Linked issue not found');
	await github.graphql(DOCS.Relates, {
		id: params.iid,
		body: `Relates to ${d.node.url}`
	});
	itemsHint(c, body.sid, session, [params.iid, body.issueId]);
	return { ok: true as const };
});

/* ---------- close ---------- */

const REASONS = { completed: 'COMPLETED', not_planned: 'NOT_PLANNED', duplicate: 'DUPLICATE' } as const;

implement('POST /items/:iid/close', async (c, { params, body, session }) => {
	if (body.reason === 'duplicate' && !body.duplicateOf) throw invalid('duplicateOf is required for duplicates');
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	const issue = requireIssue(s, params.iid);
	const pi = projectItemOf(s, issue);
	const mb = new MutationBuilder();
	if (issue.state === 'OPEN') addClose(mb, 'close', issue.id, REASONS[body.reason], body.duplicateOf);
	// Keep the board consistent: a closed item sits in a done-category status.
	const cur = pi ? toItem(s.config, s.keyRepos, issue, pi).statusId : null;
	const done = statuses(s).find((o) => o.category === 'done');
	const wanted = categoryOf(s, cur) === 'done' ? cur : (done?.id ?? null);
	if (pi && wanted && wanted !== cur) addFieldWrite(mb, 'status', s.config, s.project.id, pi.id, { field: 'status', value: wanted });
	if (mb.size) await s.github.graphql(mb.build('CloseItem'), mb.vars);
	// Closing may trigger GitHub's "Item closed" workflow (sets "Done"): keep the done status we chose.
	const item = pi && issue.state === 'OPEN' ? await reassertStatus(s, params.iid, wanted) : await fetchItem(s, params.iid);
	itemsHint(c, s.row.id, session, [params.iid]);
	return item;
});

/* ---------- comments ---------- */

interface GhComment {
	id: string;
	body: string;
	bodyHTML: string;
	createdAt: string;
	updatedAt: string;
	viewerCanUpdate: boolean;
	viewerCanDelete: boolean;
	author: { login: string; avatarUrl: string | null } | null;
	reactionGroups: { content: string; viewerHasReacted?: boolean; reactors: { totalCount: number } }[] | null;
}

function toComment(g: GhComment): Comment {
	const reactions: Record<string, number> = {};
	for (const r of g.reactionGroups ?? []) if (r.reactors.totalCount) reactions[r.content] = r.reactors.totalCount;
	const myReactions = (g.reactionGroups ?? []).filter((r) => r.viewerHasReacted).map((r) => r.content);
	return {
		id: g.id,
		author: g.author ? { login: g.author.login, avatarUrl: g.author.avatarUrl } : null,
		body: g.body,
		bodyHTML: g.bodyHTML,
		createdAt: g.createdAt,
		updatedAt: g.updatedAt,
		viewerCanUpdate: g.viewerCanUpdate,
		viewerCanDelete: g.viewerCanDelete,
		reactions,
		myReactions
	};
}

implement('GET /items/:iid/comments', async (_c, { params, query, session }) => {
	const d = await gh(session).graphql<{ node: { comments: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: GhComment[] } } | null }>(
		DOCS.Comments,
		{ id: params.iid, after: query.cursor ?? null }
	);
	if (!d.node?.comments) throw notFound('Item not found');
	const conn = d.node.comments;
	return { items: conn.nodes.map(toComment), cursor: conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null };
});

implement('POST /items/:iid/comments', async (c, { params, body, session }) => {
	const space = await getSpaceRow(c, body.sid);
	const d = await gh(session).graphql<{ addComment: { commentEdge: { node: GhComment } } }>(
		DOCS.AddComment,
		{ id: params.iid, body: body.body }
	);
	// The hint and the notices name the space: only when the caller can open it and the issue is in it. Otherwise a
	// comment on any issue could put "mentioned you in <space>" notices in other people's inboxes.
	const [inSpace] = await idsInSpace(c, session, body.sid, [params.iid]);
	if (inSpace) {
		hint(c, body.sid, { t: 'comments', itemId: inSpace, by: session.user.login, at: new Date().toISOString() });
		notifyComment(c, session, space, params.iid, body.body);
	}
	return toComment(d.addComment.commentEdge.node);
});

/** Comment changes send a `comments` hint (browsers refetch only that item's comments), only for an item of that space (REV-19). */
async function commentsHint(c: Context<AppEnv>, sid: string | undefined, session: Session, itemId: string | undefined): Promise<void> {
	const [ok] = await idsInSpace(c, session, sid, [itemId]);
	if (sid && ok) hint(c, sid, { t: 'comments', itemId: ok, by: session.user.login, at: new Date().toISOString() });
}

implement('PATCH /comments/:cid', async (c, { params, body, session }) => {
	const d = await gh(session).graphql<{ updateIssueComment: { issueComment: GhComment } }>(
		DOCS.EditComment,
		{ id: params.cid, body: body.body }
	);
	await commentsHint(c, body.sid, session, body.itemId);
	return toComment(d.updateIssueComment.issueComment);
});

implement('DELETE /comments/:cid', async (c, { params, query, session }) => {
	await gh(session).graphql(DOCS.DeleteComment, { id: params.cid });
	await commentsHint(c, query.sid, session, query.itemId);
	return null;
});

/* ---------- batch ---------- */

type BatchResult = { ok: boolean; item?: Item; error?: string };

/** REST calls the label and assignee ops of one /batch may make (load, mutation and read-back use the rest of the 50). */
export const BATCH_REST_BUDGET = 30;

/** Can this session write issues in the repo and update the space's Project? (Bulk move checks both spaces.) */
function canWriteIn(s: SpaceCtx, repoFullName: string): boolean {
	if (!s.project.viewerCanUpdate) return false;
	const r = s.project.repositories.nodes.find((x) => x.nameWithOwner.toLowerCase() === repoFullName.toLowerCase());
	return !!r && ['WRITE', 'MAINTAIN', 'ADMIN'].includes(String(r.viewerPermission ?? ''));
}

implement('POST /batch', async (c, { body, session }) => {
	const iids = new Set<string>();
	for (const op of body.ops) {
		iids.add(op.itemId);
		if (op.op === 'rank' && op.afterItemId && !isProjectItemId(op.afterItemId)) iids.add(op.afterItemId);
	}
	const s = await loadSpace(c, session, body.sid, [...iids]);
	const results: BatchResult[] = body.ops.map(() => ({ ok: true }));
	let retryAfter: number | undefined;
	const mb = new MutationBuilder();
	const aliasOf = new Map<string, number>(); // alias -> op index
	const rest: { i: number; cost: number; run: () => Promise<unknown> }[] = [];
	const settle: (StatusWrite & { i: number })[] = [];
	// Bulk move to another space: each target space is loaded once; moved issues are hinted in both spaces.
	const targets = new Map<string, Promise<SpaceCtx>>();
	const moved: { toSid: string; oldId: string; newId: string }[] = [];
	// Board field changes for History (D1), recorded for the ops that went through.
	const fieldChanges: { i: number; issueId: string; change: FieldChange }[] = [];

	body.ops.forEach((op, i) => {
		try {
			const issue = requireIssue(s, op.itemId);
			if (op.op === 'field') {
				const pi = requireProjectItem(s, issue);
				if (op.write.field === 'status') {
					// Batch moves have no transition screen: a rule that needs fields refuses the op; assign on move runs below.
					const plan = assertTransition(s, issue, pi, op.write.value as string | null, { login: session.user.login });
					if (plan?.assign) {
						const who = plan.assign;
						rest.push({ i, cost: 1, run: async () => results[i]!.ok && s.github.rest('POST', `/repos/${issue.repository.nameWithOwner}/issues/${issue.number}/assignees`, { assignees: [who] }) });
					}
				}
				const change = stateChangeFor(s, issue, op.write);
				if (change === 'close') addClose(mb, `c${i}`, issue.id);
				if (change === 'reopen') addReopen(mb, `c${i}`, issue.id);
				if (change) aliasOf.set(`c${i}`, i);
				if (op.write.field === 'status' && op.write.value) settle.push({ i, issueId: issue.id, projectItemId: pi.id, status: op.write.value as string, sent: !!change });
				addFieldWrite(mb, `o${i}`, s.config, s.project.id, pi.id, op.write);
				aliasOf.set(`o${i}`, i);
				const fc = boardFieldChange(s, toItem(s.config, s.keyRepos, issue, pi), op.write);
				if (fc) fieldChanges.push({ i, issueId: issue.id, change: fc });
			} else if (op.op === 'rank') {
				const pi = requireProjectItem(s, issue);
				const after = op.afterItemId ? (isProjectItemId(op.afterItemId) ? op.afterItemId : requireProjectItem(s, requireIssue(s, op.afterItemId)).id) : null;
				addPosition(mb, `o${i}`, s.project.id, pi.id, after);
				aliasOf.set(`o${i}`, i);
			} else if (op.op === 'transfer') {
				if (op.toSid === body.sid) throw invalid('Pick another space to move to');
				const pi = requireProjectItem(s, issue);
				if (!canWriteIn(s, issue.repository.nameWithOwner)) throw new HttpError(403, 'forbidden', `You cannot move issues out of ${issue.repository.nameWithOwner}`);
				rest.push({
					i,
					cost: 3 + (op.statusId ? 1 : 0) + (op.type ? 2 : 0),
					run: async () => {
						if (!targets.has(op.toSid)) targets.set(op.toSid, loadSpace(c, session, op.toSid));
						const t = await targets.get(op.toSid)!;
						const repo = t.repos.find((r) => r.repo_node_id === op.repoId);
						if (!repo) throw invalid('The repository is not linked to that space');
						if (!canWriteIn(t, repo.repo_full_name)) throw new HttpError(403, 'forbidden', `You cannot add items to ${t.row.key}`);
						if (op.statusId && !statuses(t).some((o) => o.id === op.statusId)) throw invalid(`No such status in ${t.row.key}`);
						let newId = issue.id;
						let number = issue.number;
						if (issue.repository.id !== op.repoId) {
							const d = await s.github.graphql<{ transferIssue: { issue: { id: string; number?: number } } }>(DOCS.Transfer, { id: issue.id, repo: op.repoId });
							newId = d.transferIssue.issue.id;
							number = d.transferIssue.issue.number ?? number;
						}
						const added = await s.github.graphql<{ addProjectV2ItemById?: { item?: { id: string } } }>(DOCS.AddToProject, { pid: t.project.id, cid: newId });
						// Out of this space's Project, so it leaves this board. Best effort: the move itself worked.
						await s.github.graphql(DOCS.RemoveFromProject, { pid: s.project.id, item: pi.id }).catch(() => undefined);
						moved.push({ toSid: t.row.id, oldId: issue.id, newId });
						// Mapping (single-item move): best effort, the move itself is done.
						const newItem = added?.addProjectV2ItemById?.item?.id;
						if (op.statusId && newItem) await moveStatus(t, newId, newItem, op.statusId, issue.state).catch(() => undefined);
						if (op.type) await moveType(t, repo.repo_full_name, number, op.type, issue).catch(() => undefined);
					}
				});
			} else {
				const base = `/repos/${issue.repository.nameWithOwner}/issues/${issue.number}`;
				const kind = op.op;
				rest.push({
					i,
					cost: (op.add.length ? 1 : 0) + (op.remove.length ? (kind === 'assignees' ? 1 : op.remove.length) : 0),
					run: async () => {
						if (op.add.length) await s.github.rest('POST', `${base}/${kind}`, kind === 'labels' ? { labels: op.add } : { assignees: op.add });
						if (op.remove.length) {
							if (kind === 'assignees') await s.github.rest('DELETE', `${base}/assignees`, { assignees: op.remove });
							else for (const l of op.remove) await s.github.rest('DELETE', `${base}/labels/${encodeURIComponent(l)}`).catch((e) => {
								if (!(e instanceof GitHubError && e.status === 404)) throw e;
							});
						}
					}
				});
			}
		} catch (e) {
			results[i] = { ok: false, error: (e as Error).message };
		}
	});

	if (mb.size) {
		try {
			const d = await s.github.graphql<{ __errors?: { path?: (string | number)[]; message: string }[] }>(mb.build('Batch'), mb.vars, { allowPartial: true });
			for (const err of d.__errors ?? []) {
				const i = aliasOf.get(String(err.path?.[0]));
				if (i !== undefined) results[i] = { ok: false, error: err.message };
			}
			// The done rule, self-healing (settleStates): read the states back, send closes or reopens a
			// stale read missed, and re-assert statuses GitHub's built-in workflows may change. Best effort.
			await settleStates(s, settle.filter((r) => results[r.i]!.ok)).catch(() => undefined);
		} catch (e) {
			if (e instanceof GitHubError && e.status === 429) retryAfter = e.retryAfter ?? 60;
			for (const i of new Set(aliasOf.values())) results[i] = { ok: false, error: e instanceof GitHubError ? e.code : (e as Error).message };
		}
	}
	// Each label removal is its own call (REV-25): ops past the budget are answered `rate_limited` with a
	// short retryAfter, so the app sends them again in the next request instead of seeing a failure.
	let restBudget = BATCH_REST_BUDGET;
	for (const r of rest) {
		if (retryAfter === undefined && r.cost > restBudget) retryAfter = 1;
		if (retryAfter !== undefined) {
			results[r.i] = { ok: false, error: 'rate_limited' };
			continue;
		}
		restBudget -= r.cost;
		try {
			await r.run();
		} catch (e) {
			if (e instanceof GitHubError && e.status === 429) retryAfter = e.retryAfter ?? 60;
			results[r.i] = { ok: false, error: e instanceof GitHubError ? e.code : (e as Error).message };
		}
	}
	await recordChanges(c.env, s.row.id, session, fieldChanges.filter((f) => results[f.i]!.ok));
	const changed = body.ops.filter((op, i) => results[i]!.ok && op.op !== 'transfer').map((op) => op.itemId);
	// Changed items, read back in one request so the browser can skip a list refetch. Best effort.
	if (changed.length && retryAfter === undefined) {
		try {
			const ids = [...new Set(changed)];
			const d = await s.github.graphql<{ nodes: (GhIssue | null)[] }>(DOCS.IssuesByIds, { iids: ids }, { allowPartial: true });
			const byId = new Map<string, Item>();
			for (const n of d?.nodes ?? []) {
				const pi = n?.id ? projectItemOf(s, n) : null;
				if (n && pi) byId.set(n.id, toItem(s.config, s.keyRepos, n, pi));
			}
			body.ops.forEach((op, i) => {
				const it = byId.get(op.itemId);
				if (results[i]!.ok && it) results[i] = { ok: true, item: it };
			});
		} catch {
			/* items stay out; the hint makes browsers refetch */
		}
	}
	itemsHint(c, s.row.id, session, [...new Set([...changed, ...moved.map((m) => m.oldId)])]);
	for (const sid of new Set(moved.map((m) => m.toSid))) itemsHint(c, sid, session, moved.filter((m) => m.toSid === sid).map((m) => m.newId));
	// "Send notifications" off (bulk change): skip our in-app, push and email notices; GitHub's own still go out.
	if (body.notify !== false) notifyBatch(c, s, body.ops.filter((_, i) => results[i]!.ok));
	return retryAfter !== undefined ? { results, retryAfter } : { results };
});

/** Status in the target space after a move: the field write, plus a close or reopen when its category says so. */
async function moveStatus(t: SpaceCtx, issueId: string, projectItemId: string, statusId: string, state: 'OPEN' | 'CLOSED') {
	const mb = new MutationBuilder();
	addFieldWrite(mb, 'st', t.config, t.project.id, projectItemId, { field: 'status', value: statusId });
	const done = categoryOf(t, statusId) === 'done';
	if (done && state === 'OPEN') addClose(mb, 'cl', issueId);
	if (!done && state === 'CLOSED') addReopen(mb, 'cl', issueId);
	await t.github.graphql(mb.build('MoveStatus'), mb.vars);
}

/** Work type in the target space after a move: native issue type, or the `type:` label swapped. */
async function moveType(t: SpaceCtx, fullName: string, number: number, type: string, issue: { issueType?: { name: string } | null; labels: { nodes: { name: string }[] } }) {
	const path = `/repos/${fullName}/issues/${number}`;
	const w = await typeWrite(t, fullName, type, issue.issueType?.name ?? null);
	if (w.native !== undefined) await t.github.rest('PATCH', path, { type: w.native });
	for (const l of issue.labels.nodes.map((x) => x.name).filter((n) => isTypeLabel(n) && n.toLowerCase() !== w.addLabel))
		await t.github.rest('DELETE', `${path}/labels/${encodeURIComponent(l)}`).catch(() => undefined);
	if (w.addLabel) await t.github.rest('POST', `${path}/labels`, { labels: [w.addLabel] });
}

/* ---------- markdown ---------- */

implement('POST /markdown', async (_c, { body, session }) => {
	const res = await gh(session).raw('POST', '/markdown', { text: body.text, mode: 'gfm', ...(body.repo?.includes('/') ? { context: body.repo } : {}) }, { headers: { accept: 'text/html' } });
	if (!res.ok) throw new HttpError(502, 'github_error', `GitHub markdown render failed (${res.status})`);
	return { html: await res.text() };
});
