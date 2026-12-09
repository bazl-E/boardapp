import type { FieldWrite } from '@boardapp/shared/api';
import type { Comment, Item, StatusCategory } from '@boardapp/shared/domain';
import type { Context } from 'hono';
import { gh, itemsHint } from '../ctx';
import type { AppEnv, Session } from '../env';
import { HttpError, invalid, notFound } from '../errors';
import { GitHubError } from '../github';
import { addClose, addFieldWrite, addPosition, addReopen, MutationBuilder } from '../gql';
import { implement } from '../routes';
import {
	categoryOf,
	fetchItem,
	getSpaceRow,
	loadSpace,
	projectItemOf,
	requireIssue,
	requireProjectItem,
	statuses,
	toItem,
	toRef,
	type GhIssue,
	type GhValues,
	type SpaceCtx
} from '../space';
import { scanPages } from './items-scan';

// 1,000 items per request: under the 50-subrequest limit, and keeps JSON parsing within the free plan's CPU budget.
const MAX_PAGES_PER_REQUEST = 10;

/* ---------- list ---------- */

implement('GET /spaces/:sid/items', async (c, { params, query, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const { items, cursor } = await scanPages(s, MAX_PAGES_PER_REQUEST, query.cursor);
	return { items: items.map((it) => toItem(s.config, s.keyRepos, it.issue, it.values, it.position)), cursor };
});

/* ---------- field writes with the done rule ---------- */

/**
 * The status rule: moving into a done-category status closes the issue FIRST, then sets the
 * status (GitHub's built-in workflow may set "Done" on close; our explicit value is written last).
 * Moving out of done reopens the issue first.
 */
export function stateChangeFor(s: SpaceCtx, issue: GhIssue, w: FieldWrite): 'close' | 'reopen' | null {
	if (w.field !== 'status' || w.value === null) return null;
	const cat: StatusCategory | null = categoryOf(s, w.value);
	if (!cat) throw invalid(`Unknown status ${w.value}`);
	if (cat === 'done' && issue.state === 'OPEN') return 'close';
	if (cat !== 'done' && issue.state === 'CLOSED') return 'reopen';
	return null;
}

async function writeField(s: SpaceCtx, issue: GhIssue, pi: GhValues, w: FieldWrite): Promise<void> {
	const change = stateChangeFor(s, issue, w);
	if (change) {
		const mb = new MutationBuilder();
		if (change === 'close') addClose(mb, 'close', issue.id, 'COMPLETED');
		else addReopen(mb, 'reopen', issue.id);
		await s.github.graphql(mb.build(change === 'close' ? 'CloseIssue' : 'ReopenIssue'), mb.vars);
	}
	const mb = new MutationBuilder();
	addFieldWrite(mb, 'set', s.config, s.project.id, pi.id, w);
	await s.github.graphql(mb.build('SetField'), mb.vars);
}

implement('PATCH /items/:iid/fields', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	const issue = requireIssue(s, params.iid);
	const pi = requireProjectItem(s, issue);
	const { sid: _sid, ...w } = body;
	await writeField(s, issue, pi, w as FieldWrite);
	const item = await fetchItem(s, params.iid);
	itemsHint(c, s.row.id, session, [params.iid]);
	return item;
});

/* ---------- create ---------- */

export const reqMarker = (id: string) => `<!-- boardapp:req:${id} -->`;

interface RestIssue {
	node_id: string;
	number: number;
	body: string | null;
}

const ADD_TO_PROJECT = `mutation AddToProject($pid: ID!, $cid: ID!) { addProjectV2ItemById(input: { projectId: $pid, contentId: $cid }) { item { id } } }`;

implement('POST /spaces/:sid/items', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const repo = s.repos.find((r) => r.repo_node_id === body.repo);
	if (!repo) throw invalid('That repository is not linked to the space');
	const marker = reqMarker(body.clientRequestId);

	// A retry finds the first attempt by its hidden marker (recent issues by this user, no search-index lag).
	const recent = await s.github.rest<RestIssue[]>(
		'GET',
		`/repos/${repo.repo_full_name}/issues?creator=${encodeURIComponent(session.user.login)}&state=all&sort=created&direction=desc&per_page=30`
	);
	let issueId = recent.find((i) => i.body?.includes(marker))?.node_id;

	if (!issueId) {
		const labels = [...(body.labels ?? [])];
		const payload: Record<string, unknown> = { title: body.title, body: `${body.body}\n\n${marker}`.trimStart(), assignees: body.assignees, labels };
		if (body.type) {
			if (s.config.workTypes.mode === 'native') payload.type = body.type;
			else labels.push(`type:${body.type.toLowerCase()}`);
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
	if (status?.value && categoryOf(s, status.value) === 'done') addClose(mb, 'close', issueId, 'COMPLETED');
	body.fields.forEach((w, i) => addFieldWrite(mb, `f${i}`, s.config, s.project.id, itemId, w));
	if (body.parentId) mb.add('parent', `addSubIssue(input: { issueId: ${mb.v('ID!', body.parentId)}, subIssueId: ${mb.v('ID!', issueId)} }) { issue { id } }`);
	if (body.afterItemId !== undefined) addPosition(mb, 'pos', s.project.id, itemId, body.afterItemId ?? null);
	if (mb.size) await s.github.graphql(mb.build('CreateItemFields'), mb.vars);

	const item = await fetchItem(s, issueId);
	itemsHint(c, s.row.id, session, body.parentId ? [issueId, body.parentId] : [issueId]);
	return item;
});

/* ---------- detail and edit ---------- */

const REF_F = `fragment RefF on Issue { id number title state repository { id nameWithOwner } issueType { name } }`;
const DETAIL_Q = `query ItemDetail($id: ID!) { node(id: $id) { ... on Issue {
  body bodyHTML createdAt url viewerCanUpdate
  author { login avatarUrl }
  parent { ...RefF }
  subIssues(first: 100) { nodes { ...RefF } }
  blockedBy(first: 50) { nodes { ...RefF } }
  blocking(first: 50) { nodes { ...RefF } }
  timelineItems(first: 100, itemTypes: [CROSS_REFERENCED_EVENT, PROJECT_V2_ITEM_STATUS_CHANGED_EVENT]) { nodes { __typename
    ... on CrossReferencedEvent { source { __typename ... on Issue { ...RefF } } }
    ... on ProjectV2ItemStatusChangedEvent { createdAt actor { login avatarUrl } previousStatus status project { id } } } }
} } }
${REF_F}`;

/** Fallback when the newer fields (dependencies, status-change events) are refused by the schema. */
const DETAIL_MIN_Q = `query ItemDetailMin($id: ID!) { node(id: $id) { ... on Issue {
  body bodyHTML createdAt url viewerCanUpdate
  author { login avatarUrl }
  parent { ...RefF }
  subIssues(first: 100) { nodes { ...RefF } }
  timelineItems(first: 100, itemTypes: [CROSS_REFERENCED_EVENT]) { nodes { __typename
    ... on CrossReferencedEvent { source { __typename ... on Issue { ...RefF } } } } }
} } }
${REF_F}`;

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
}

implement('GET /items/:iid', async (c, { params, query, session }) => {
	const s = await loadSpace(c, session, query.sid, [params.iid]);
	const issue = requireIssue(s, params.iid);
	const pi = requireProjectItem(s, issue);
	const [det, watch] = await Promise.all([
		readDetail(s.github, params.iid),
		c.env.DB.prepare('select 1 as w from watches where user_id = ?1 and issue_node_id = ?2').bind(session.user.id, params.iid).first()
	]);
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
		viewerCanUpdate: det.viewerCanUpdate,
		watching: !!watch
	};
});

implement('PATCH /items/:iid', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	const issue = requireIssue(s, params.iid);
	const path = `/repos/${issue.repository.nameWithOwner}/issues/${issue.number}`;
	const patch: Record<string, unknown> = {};
	if (body.title !== undefined) patch.title = body.title;
	if (body.body !== undefined) {
		const m = /<!-- boardapp:req:[^>]*-->/.exec((await s.github.rest<{ body: string | null }>('GET', path)).body ?? '');
		patch.body = m ? `${body.body}\n\n${m[0]}` : body.body;
	}
	if (body.assignees !== undefined) patch.assignees = body.assignees;
	let labels = body.labels;
	if (body.type !== undefined) {
		if (s.config.workTypes.mode === 'native') patch.type = body.type;
		else {
			labels = (labels ?? issue.labels.nodes.map((l) => l.name)).filter((l) => !/^type:/i.test(l));
			if (body.type) labels.push(`type:${body.type.toLowerCase()}`);
		}
	}
	if (labels !== undefined) patch.labels = labels;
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
	if (body.statusOptionId) await writeField(s, issue, pi, { field: 'status', value: body.statusOptionId });
	const mb = new MutationBuilder();
	addPosition(mb, 'pos', s.project.id, pi.id, afterId);
	await s.github.graphql(mb.build('Rank'), mb.vars);
	const item = await fetchItem(s, params.iid);
	itemsHint(c, s.row.id, session, [params.iid]);
	return item;
});

/* ---------- links ---------- */

async function simpleMutation(c: Context<AppEnv>, session: Session, sid: string, name: string, field: string, input: Record<string, string>, hintIds: string[]) {
	await getSpaceRow(c, sid); // the space must exist (hints go to its room)
	const mb = new MutationBuilder();
	const args = Object.entries(input)
		.map(([k, v]) => `${k}: ${mb.v('ID!', v)}`)
		.join(', ');
	mb.add('r', `${field}(input: { ${args} }) { clientMutationId }`);
	await gh(session).graphql(mb.build(name), mb.vars);
	itemsHint(c, sid, session, hintIds);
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
	const d = await github.graphql<{ node: { url: string } | null }>(`query IssueUrl($id: ID!) { node(id: $id) { ... on Issue { url } } }`, { id: body.issueId });
	if (!d.node?.url) throw notFound('Linked issue not found');
	await github.graphql(`mutation Relates($id: ID!, $body: String!) { addComment(input: { subjectId: $id, body: $body }) { clientMutationId } }`, {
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
	if (pi && done && categoryOf(s, cur) !== 'done') addFieldWrite(mb, 'status', s.config, s.project.id, pi.id, { field: 'status', value: done.id });
	if (mb.size) await s.github.graphql(mb.build('CloseItem'), mb.vars);
	const item = await fetchItem(s, params.iid);
	itemsHint(c, s.row.id, session, [params.iid]);
	return item;
});

/* ---------- comments ---------- */

const COMMENT_F = `fragment CommentF on IssueComment {
  id body bodyHTML createdAt updatedAt viewerCanUpdate viewerCanDelete
  author { login avatarUrl }
  reactionGroups { content reactors { totalCount } }
}`;

interface GhComment {
	id: string;
	body: string;
	bodyHTML: string;
	createdAt: string;
	updatedAt: string;
	viewerCanUpdate: boolean;
	viewerCanDelete: boolean;
	author: { login: string; avatarUrl: string | null } | null;
	reactionGroups: { content: string; reactors: { totalCount: number } }[] | null;
}

function toComment(g: GhComment): Comment {
	const reactions: Record<string, number> = {};
	for (const r of g.reactionGroups ?? []) if (r.reactors.totalCount) reactions[r.content] = r.reactors.totalCount;
	return {
		id: g.id,
		author: g.author ? { login: g.author.login, avatarUrl: g.author.avatarUrl } : null,
		body: g.body,
		bodyHTML: g.bodyHTML,
		createdAt: g.createdAt,
		updatedAt: g.updatedAt,
		viewerCanUpdate: g.viewerCanUpdate,
		viewerCanDelete: g.viewerCanDelete,
		reactions
	};
}

implement('GET /items/:iid/comments', async (_c, { params, query, session }) => {
	const d = await gh(session).graphql<{ node: { comments: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: GhComment[] } } | null }>(
		`query Comments($id: ID!, $after: String) { node(id: $id) { ... on Issue { comments(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes { ...CommentF } } } } }\n${COMMENT_F}`,
		{ id: params.iid, after: query.cursor ?? null }
	);
	if (!d.node?.comments) throw notFound('Item not found');
	const conn = d.node.comments;
	return { items: conn.nodes.map(toComment), cursor: conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null };
});

implement('POST /items/:iid/comments', async (c, { params, body, session }) => {
	await getSpaceRow(c, body.sid);
	const d = await gh(session).graphql<{ addComment: { commentEdge: { node: GhComment } } }>(
		`mutation AddComment($id: ID!, $body: String!) { addComment(input: { subjectId: $id, body: $body }) { commentEdge { node { ...CommentF } } } }\n${COMMENT_F}`,
		{ id: params.iid, body: body.body }
	);
	itemsHint(c, body.sid, session, [params.iid]);
	return toComment(d.addComment.commentEdge.node);
});

implement('PATCH /comments/:cid', async (_c, { params, body, session }) => {
	const d = await gh(session).graphql<{ updateIssueComment: { issueComment: GhComment } }>(
		`mutation EditComment($id: ID!, $body: String!) { updateIssueComment(input: { id: $id, body: $body }) { issueComment { ...CommentF } } }\n${COMMENT_F}`,
		{ id: params.cid, body: body.body }
	);
	return toComment(d.updateIssueComment.issueComment);
});

implement('DELETE /comments/:cid', async (_c, { params, session }) => {
	await gh(session).graphql(`mutation DeleteComment($id: ID!) { deleteIssueComment(input: { id: $id }) { clientMutationId } }`, { id: params.cid });
	return null;
});

/* ---------- batch ---------- */

type BatchResult = { ok: boolean; item?: Item; error?: string };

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
	const rest: { i: number; run: () => Promise<unknown> }[] = [];

	body.ops.forEach((op, i) => {
		try {
			const issue = requireIssue(s, op.itemId);
			if (op.op === 'field') {
				const pi = requireProjectItem(s, issue);
				const change = stateChangeFor(s, issue, op.write);
				if (change === 'close') addClose(mb, `c${i}`, issue.id);
				if (change === 'reopen') addReopen(mb, `c${i}`, issue.id);
				if (change) aliasOf.set(`c${i}`, i);
				addFieldWrite(mb, `o${i}`, s.config, s.project.id, pi.id, op.write);
				aliasOf.set(`o${i}`, i);
			} else if (op.op === 'rank') {
				const pi = requireProjectItem(s, issue);
				const after = op.afterItemId ? (isProjectItemId(op.afterItemId) ? op.afterItemId : requireProjectItem(s, requireIssue(s, op.afterItemId)).id) : null;
				addPosition(mb, `o${i}`, s.project.id, pi.id, after);
				aliasOf.set(`o${i}`, i);
			} else {
				const base = `/repos/${issue.repository.nameWithOwner}/issues/${issue.number}`;
				const kind = op.op;
				rest.push({
					i,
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
		} catch (e) {
			if (e instanceof GitHubError && e.status === 429) retryAfter = e.retryAfter ?? 60;
			for (const i of new Set(aliasOf.values())) results[i] = { ok: false, error: e instanceof GitHubError ? e.code : (e as Error).message };
		}
	}
	for (const r of rest) {
		if (retryAfter !== undefined) {
			results[r.i] = { ok: false, error: 'rate_limited' };
			continue;
		}
		try {
			await r.run();
		} catch (e) {
			if (e instanceof GitHubError && e.status === 429) retryAfter = e.retryAfter ?? 60;
			results[r.i] = { ok: false, error: e instanceof GitHubError ? e.code : (e as Error).message };
		}
	}
	const changed = body.ops.filter((_, i) => results[i]!.ok).map((op) => op.itemId);
	itemsHint(c, s.row.id, session, [...new Set(changed)]);
	return retryAfter !== undefined ? { results, retryAfter } : { results };
});

/* ---------- markdown ---------- */

implement('POST /markdown', async (_c, { body, session }) => {
	const res = await gh(session).raw('POST', '/markdown', { text: body.text, mode: 'gfm', ...(body.repo?.includes('/') ? { context: body.repo } : {}) }, { headers: { accept: 'text/html' } });
	if (!res.ok) throw new HttpError(502, 'github_error', `GitHub markdown render failed (${res.status})`);
	return { html: await res.text() };
});
