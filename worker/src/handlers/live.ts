import { DOCS } from '../gql-docs';
import type { LiveHint } from '@boardapp/shared/domain';
import { gh, mapLimit } from '../ctx';
import { verifyHmacSha256 } from '../crypto';
import { HttpError, notFound } from '../errors';
import { implement } from '../routes';
import { sendHint } from '../space-room';
import { getSpaceRow, toItem, toKeyRepos, type GhIssue, type GhValues, type RepoRow, type SpaceRow } from '../space';
import { defaultConfig } from '@boardapp/shared/config';
import type { Item } from '@boardapp/shared/domain';
import { compileAst, parseQuery, QueryError, toGitHubSearch, type QueryAst } from '@boardapp/shared/query/index';

/* ---------- live ---------- */

implement('GET /spaces/:sid/live', async (c, { params, session }) => {
	if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') throw new HttpError(426, 'upgrade_required', 'Expected a WebSocket upgrade');
	const { row } = await getSpaceRow(c, params.sid);
	const d = await gh(session).graphql<{ node: { id: string } | null }>(DOCS.CanRead, { id: row.project_node_id }, { allowPartial: true });
	if (!d.node?.id) throw notFound('You cannot open this space');
	const stub = c.env.SPACE_ROOM.get(c.env.SPACE_ROOM.idFromName(row.id));
	return stub.fetch(new Request(`https://room/connect?login=${encodeURIComponent(session.user.login)}`, { headers: c.req.raw.headers }));
});

/* ---------- webhooks ---------- */

interface WebhookPayload {
	sender?: { login?: string };
	repository?: { full_name?: string };
	issue?: { node_id?: string };
	sub_issue?: { node_id?: string };
	parent_issue?: { node_id?: string };
	blocking_issue?: { node_id?: string };
	blocked_issue?: { node_id?: string };
	pull_request?: { node_id?: string };
	projects_v2_item?: { project_node_id?: string; content_node_id?: string };
}

/** Item ids a delivery is about. */
export function webhookItemIds(p: WebhookPayload): string[] {
	const ids = [p.issue, p.sub_issue, p.parent_issue, p.blocking_issue, p.blocked_issue].map((x) => x?.node_id).filter((x): x is string => !!x);
	if (p.projects_v2_item?.content_node_id) ids.push(p.projects_v2_item.content_node_id);
	return [...new Set(ids)];
}

implement('POST /webhooks/github', async (c) => {
	const raw = await c.req.arrayBuffer();
	if (!(await verifyHmacSha256(c.env.WEBHOOK_SECRET, raw, c.req.header('x-hub-signature-256')))) throw new HttpError(401, 'bad_signature', 'Invalid webhook signature');
	const delivery = c.req.header('x-github-delivery');
	const event = c.req.header('x-github-event') ?? 'unknown';
	if (!delivery) throw new HttpError(400, 'invalid', 'Missing X-GitHub-Delivery');
	const ins = await c.env.DB.prepare('insert or ignore into webhook_deliveries (delivery_id, event) values (?1, ?2)').bind(delivery, event).run();
	if (!ins.meta.changes) return c.json({ accepted: false }, 200); // duplicate delivery

	let p: WebhookPayload;
	try {
		p = JSON.parse(new TextDecoder().decode(raw)) as WebhookPayload;
	} catch {
		throw new HttpError(400, 'invalid', 'Payload is not JSON');
	}
	const ids = webhookItemIds(p);
	const spaceIds = new Set<string>();
	if (p.repository?.full_name) {
		const r = await c.env.DB.prepare('select space_id from space_repos where repo_full_name = ?1 collate nocase').bind(p.repository.full_name).all<{ space_id: string }>();
		for (const x of r.results) spaceIds.add(x.space_id);
	}
	if (p.projects_v2_item?.project_node_id) {
		const r = await c.env.DB.prepare('select id from spaces where project_node_id = ?1').bind(p.projects_v2_item.project_node_id).all<{ id: string }>();
		for (const x of r.results) spaceIds.add(x.id);
	}
	if (ids.length && spaceIds.size) {
		const h: LiveHint = { t: 'items', ids, by: p.sender?.login ?? 'github', at: new Date().toISOString() };
		const work = Promise.all([...spaceIds].map((sid) => sendHint(c.env, sid, h))).catch((e) => console.warn('webhook hint failed', String(e)));
		try {
			c.executionCtx.waitUntil(work);
		} catch {
			await work;
		}
	}
	return c.json({ accepted: true }, 202);
});

/* ---------- search (basic) ---------- */

const SEARCH_Q = DOCS.Search;

type SearchValues = GhValues & {
	project: { id: string };
	fieldValues: { nodes: { optionId?: string; name?: string; iterationId?: string; title?: string; field?: { id?: string; name?: string } }[] };
};

/** Input that uses query syntax (operators or keywords); anything else is plain text, searched as before. */
export function looksLikeQuery(q: string): boolean {
	return /[=~<>]|!=|\b(AND|OR|NOT|IN|IS|ORDER\s+BY)\b/.test(q);
}

/**
 * Parse `q` for search: `{ ast }` for query syntax, `{ text }` for plain words.
 * A query with a syntax error is a 400 with the error position in `details`.
 */
export function parseSearch(q: string): { ast: QueryAst } | { text: string } {
	if (!looksLikeQuery(q)) return { text: q };
	const r = parseQuery(q);
	if (!r.ok) throw new HttpError(400, 'invalid_query', r.error.message, undefined, { start: r.error.start, end: r.error.end });
	return { ast: r.ast };
}
const FIELD_NAMES = { status: 'status', priority: 'priority', sprint: 'sprint', points: 'story points', due: 'due date' } as const;

implement('GET /search', async (c, { query, session }) => {
	let rows = (await c.env.DB.prepare('select id, project_node_id, owner_login, owner_type, project_number, key, sync_mode from spaces order by created_at limit 100').all<SpaceRow>()).results;
	if (query.spaces) {
		const want = new Set(query.spaces.split(',').map((x) => x.trim()));
		rows = rows.filter((r) => want.has(r.id));
	}
	if (!rows.length) return { results: [], cursor: null, partial: false };
	const repoRows = await mapLimit(rows, 6, (r) =>
		c.env.DB.prepare('select repo_node_id, repo_full_name, webhook_id from space_repos where space_id = ?1').bind(r.id).all<RepoRow>().then((x) => x.results)
	);
	const byProject = new Map(rows.map((r, i) => [r.project_node_id, { row: r, repos: repoRows[i]! }]));
	const repoNames = [...new Set(repoRows.flat().map((r) => r.repo_full_name))];
	const partial = repoNames.length > 20;
	// Query syntax: push what GitHub search can express, filter the rest after fetching.
	const parsed = parseSearch(query.q);
	const repoQ = repoNames.slice(0, 20);
	const split = 'ast' in parsed ? toGitHubSearch(parsed.ast, { repos: repoQ }) : null;
	const q = split ? split.q : `${'text' in parsed ? parsed.text : query.q} is:issue ${repoQ.map((n) => `repo:${n}`).join(' ')}`;
	const d = await gh(session).graphql<{ search: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: (GhIssue & { __typename: string; projectItems: { nodes: SearchValues[] } })[] } }>(
		SEARCH_Q,
		{ q, after: query.cursor ?? null }
	);
	const results: { spaceId: string; spaceKey: string; item: Item }[] = [];
	/** Same item with option and iteration names in place of ids, so the evaluator can match names without a space. */
	const named: Item[] = [];
	for (const n of d.search.nodes) {
		if (n.__typename !== 'Issue') continue;
		for (const pi of n.projectItems.nodes) {
			const sp = byProject.get(pi.project.id);
			if (!sp) continue;
			// Field ids come from the values themselves (by field name), so no config read per space.
			const cfg = defaultConfig({ key: sp.row.key, name: '', defaultRepo: '', type: 'kanban' });
			for (const v of pi.fieldValues.nodes) {
				const name = v.field?.name?.toLowerCase();
				for (const [k, fname] of Object.entries(FIELD_NAMES)) if (name === fname && v.field?.id) cfg.fields[k as keyof typeof FIELD_NAMES] = v.field.id;
			}
			const item = toItem(cfg, toKeyRepos(sp.repos), n, pi);
			results.push({ spaceId: sp.row.id, spaceKey: sp.row.key, item });
			type NamedValue = { optionId?: string; name?: string; iterationId?: string; title?: string };
			const nameOf = (id: string | null): NamedValue | null =>
				id ? ((pi.fieldValues.nodes as NamedValue[]).find((v) => v.optionId === id || v.iterationId === id) ?? null) : null;
			named.push({
				...item,
				statusId: nameOf(item.statusId)?.name ?? item.statusId,
				priorityId: nameOf(item.priorityId)?.name ?? item.priorityId,
				sprintId: nameOf(item.sprintId)?.title ?? item.sprintId
			});
		}
	}
	let out = results;
	if (split && 'ast' in parsed) {
		try {
			const cq = compileAst(parsed.ast, { me: session.user.login });
			const keep = results.map((r, i) => ({ r, n: named[i]! })).filter((x) => !split.postFilter || cq.filter(x.n));
			if (cq.compare) keep.sort((a, b) => cq.compare!(a.n, b.n));
			out = keep.map((x) => x.r);
		} catch (e) {
			if (e instanceof QueryError) throw new HttpError(400, 'invalid_query', e.message, undefined, { start: e.start, end: e.end });
			throw e;
		}
	}
	return { results: out, cursor: d.search.pageInfo.hasNextPage ? d.search.pageInfo.endCursor : null, partial };
});
