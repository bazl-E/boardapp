import { DOCS } from '../gql-docs';
import type { LiveHint } from '@boardapp/shared/domain';
import { gh, mapLimit } from '../ctx';
import { verifyHmacSha256 } from '../crypto';
import { HttpError, notFound } from '../errors';
import { GitHubError } from '../github';
import type { Context } from 'hono';
import type { AppEnv, Session } from '../env';
import { implement } from '../routes';
import { sendHint } from '../space-room';
import { applyPrRulesOnPoll, applyPullRequest, applySmartCommits } from '../automation';
import { getSpaceRow, sprints, toItem, toKeyRepos, toRef, type GhIssue, type GhProject, type GhValues, type RepoRow, type SpaceRow } from '../space';
import { decodeConfig, defaultConfig } from '@boardapp/shared/config';
import type { Item } from '@boardapp/shared/domain';
import { compileAst, parseQuery, queryNeeds, QueryError, toGitHubSearch, walk, type HistoryEvent, type QueryAst, type QueryContext } from '@boardapp/shared/query/index';
import { group as groupVersions, type RestMilestone } from './extras';
import { REPORT_BATCH } from './reports';
import type { GitHub } from '../github';
import { actorSession } from '../automation';
import { addPending, checkGithubLater, checkGithubChanges } from '../github-notify';

/* ---------- live ---------- */

/** Browsers always send Origin on WebSocket handshakes; it must be this Worker's origin or APP_URL's. */
export function allowedOrigin(origin: string | undefined, requestUrl: string, appUrl?: string): boolean {
	if (!origin) return false;
	const ok = new Set([new URL(requestUrl).origin]);
	try {
		if (appUrl) ok.add(new URL(appUrl).origin);
	} catch {
		/* bad APP_URL: only the request origin */
	}
	return ok.has(origin);
}

implement('GET /spaces/:sid/live', async (c, { params, session }) => {
	if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') throw new HttpError(426, 'upgrade_required', 'Expected a WebSocket upgrade');
	// REV-20: the handshake is a GET, so the X-Boardapp check does not apply; require our own Origin.
	if (!allowedOrigin(c.req.header('origin'), c.req.url, c.env.APP_URL)) throw new HttpError(403, 'bad_origin', 'WebSocket connections are only accepted from the app');
	const { row } = await getSpaceRow(c, params.sid);
	const d = await gh(session).graphql<{ node: { id: string } | null }>(DOCS.CanRead, { id: row.project_node_id }, { allowPartial: true });
	if (!d.node?.id) throw notFound('You cannot open this space');
	const stub = c.env.SPACE_ROOM.get(c.env.SPACE_ROOM.idFromName(row.id));
	return stub.fetch(new Request(`https://room/connect?login=${encodeURIComponent(session.user.login)}`, { headers: c.req.raw.headers }));
});

/* ---------- changes poll (REV-04) ---------- */

/** GitHub search wants whole seconds. */
const searchTime = (iso: string) => new Date(iso).toISOString().replace(/\.\d{3}Z$/, 'Z');

implement('GET /spaces/:sid/changes', async (c, { params, query, session }) => {
	const { row, repos } = await getSpaceRow(c, params.sid);
	// Clock skew and search indexing lag: the next poll starts a little before this one.
	const now = new Date(Date.now() - 30_000).toISOString();
	const since = searchTime(query.since);
	const names = repos.map((r) => r.repo_full_name);
	const q = `is:issue updated:>=${since} ${names.slice(0, 20).map((n) => `repo:${n}`).join(' ')}`;
	const d = await gh(session).graphql<{
		project: { id?: string; updatedAt?: string } | null;
		search: { issueCount: number; nodes: { __typename: string; id?: string }[] } | null;
	}>(DOCS.Changes, { pid: row.project_node_id, q }, { allowPartial: true });
	if (!d.project?.id) throw notFound('You cannot open this space on GitHub, or the Project was deleted');
	const ids = (d.search?.nodes ?? []).filter((n) => n.__typename === 'Issue' && n.id).map((n) => n.id!);
	const projectChanged = !!d.project.updatedAt && Date.parse(d.project.updatedAt) >= Date.parse(query.since);
	const full = projectChanged || !d.search || d.search.issueCount > ids.length || names.length > 20;
	// PR automation for spaces without webhooks (best effort: a failure never breaks the poll).
	if (row.sync_mode === 'poll' && ids.length) {
		try {
			for (const id of await applyPrRulesOnPoll(c, session, row.id, ids)) if (!ids.includes(id)) ids.push(id);
		} catch (e) {
			console.warn('poll automation failed', String(e));
		}
	}
	// github.com changes notify too (github-notify.ts): read with this person's token after the response. Pending
	// issues of the space (left by an earlier check) are read even when nothing changed now.
	checkGithubLater(c, session.token, { row, repos }, ids);
	return { ids, full, now };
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

/** Deliveries whose changes may notify (webhook mode). */
export const GITHUB_NOTIFY_EVENTS: ReadonlySet<string> = new Set(['issues', 'issue_comment', 'projects_v2_item']);

async function githubFromWebhook(c: Context<AppEnv>, sid: string, ids: string[]): Promise<void> {
	const space = await getSpaceRow(c, sid);
	const actor = await actorSession(c.env, sid);
	if (!('session' in actor)) return addPending(c.env, sid, ids);
	await checkGithubChanges(c.env, actor.session.token, space, ids);
}

/** Item ids a delivery is about. */
export function webhookItemIds(p: WebhookPayload): string[] {
	const ids = [p.issue, p.sub_issue, p.parent_issue, p.blocking_issue, p.blocked_issue].map((x) => x?.node_id).filter((x): x is string => !!x);
	if (p.projects_v2_item?.content_node_id) ids.push(p.projects_v2_item.content_node_id);
	return [...new Set(ids)];
}

/** GitHub caps webhook payloads at 25 MB; anything bigger is not from GitHub. */
const MAX_WEBHOOK_BODY = 25 * 1024 * 1024;

implement('POST /webhooks/github', async (c) => {
	const len = Number(c.req.header('content-length'));
	if (!c.req.header('x-hub-signature-256')?.startsWith('sha256=')) throw new HttpError(401, 'bad_signature', 'Invalid webhook signature');
	if (Number.isFinite(len) && len > MAX_WEBHOOK_BODY) throw new HttpError(413, 'too_large', 'The delivery is too large');
	const raw = await c.req.arrayBuffer();
	if (raw.byteLength > MAX_WEBHOOK_BODY) throw new HttpError(413, 'too_large', 'The delivery is too large');
	if (!(await verifyHmacSha256(c.env.WEBHOOK_SECRET, raw, c.req.header('x-hub-signature-256')))) throw new HttpError(401, 'bad_signature', 'Invalid webhook signature');
	const delivery = c.req.header('x-github-delivery');
	const event = c.req.header('x-github-event') ?? 'unknown';
	if (!delivery) throw new HttpError(400, 'invalid', 'Missing X-GitHub-Delivery');
	const seen = await c.env.DB.prepare('select 1 as x from webhook_deliveries where delivery_id = ?1').bind(delivery).first();
	if (seen) return c.json({ accepted: false }, 200); // duplicate delivery
	// The delivery is recorded only after routing worked (REV-29), so a redelivery of one that
	// failed half way (bad JSON, D1 error) is processed again instead of being dropped as a duplicate.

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
	const ins = await c.env.DB.prepare('insert or ignore into webhook_deliveries (delivery_id, event) values (?1, ?2)').bind(delivery, event).run();
	if (!ins.meta.changes) return c.json({ accepted: false }, 200); // a parallel redelivery got here first
	if (ids.length && spaceIds.size) {
		const h: LiveHint = { t: 'items', ids, by: p.sender?.login ?? 'github', at: new Date().toISOString() };
		const work = Promise.all([...spaceIds].map((sid) => sendHint(c.env, sid, h))).catch((e) => console.warn('webhook hint failed', String(e)));
		try {
			c.executionCtx.waitUntil(work);
		} catch {
			await work;
		}
	}
	// github.com changes notify (github-notify.ts), read with the Automation person's token after the response; without
	// one the issues wait for the next check.
	if (spaceIds.size && ids.length && GITHUB_NOTIFY_EVENTS.has(event)) {
		const notifyWork = Promise.all([...spaceIds].map((sid) => githubFromWebhook(c, sid, ids).catch((e) => console.warn('github notify failed', String(e)))));
		try {
			c.executionCtx.waitUntil(notifyWork);
		} catch {
			await notifyWork;
		}
	}
	// Development automation: PR rules and smart commits (automation.ts), after the response.
	if (spaceIds.size && (event === 'pull_request' || event === 'push')) {
		const run = (sid: string) => (event === 'pull_request' ? applyPullRequest(c, sid, p as never) : applySmartCommits(c, sid, p as never));
		const auto = Promise.all([...spaceIds].map((sid) => run(sid).catch((e) => console.warn('automation failed', String(e)))));
		try {
			c.executionCtx.waitUntil(auto);
		} catch {
			await auto;
		}
	}
	return c.json({ accepted: true }, 202);
});

/* ---------- search: item history for WAS and CHANGED ---------- */

export type TimelineNode = {
	__typename: string;
	createdAt?: string;
	actor?: { login?: string } | null;
	assignee?: { login?: string } | null;
	label?: { name?: string } | null;
	previousStatus?: string | null;
	status?: string | null;
};

export function usesHistory(ast: QueryAst): boolean {
	let found = false;
	if (ast.where) walk(ast.where, (e) => void (e.type === 'history' && (found = true)));
	return found;
}

/** Whether a query needs the hits' links (`linked`) or votes (`votes`, also in ORDER BY). */
export function usesLinksOrVotes(ast: QueryAst): { links: boolean; votes: boolean } {
	const out = { links: false, votes: false };
	const see = (name: string) => {
		if (name === 'linked') out.links = true;
		if (name === 'votes') out.votes = true;
	};
	if (ast.where) walk(ast.where, (e) => void ('field' in e && see(e.field.name)));
	for (const o of ast.orderBy) see(o.field.name);
	return out;
}

type LinkRef = Parameters<typeof toRef>[2];
/** Linked keys (blocked by and blocking, keyed with the hit's space) and +1 count of one issue. */
export function linksAndVotes(
	node: { reactionGroups?: { content: string; reactors: { totalCount: number } }[]; blockedBy?: { nodes: LinkRef[] }; blocking?: { nodes: LinkRef[] } },
	keyOf: (r: LinkRef) => string
): { links: string[]; votes: number } {
	const refs = [...(node.blockedBy?.nodes ?? []), ...(node.blocking?.nodes ?? [])].filter(Boolean);
	return {
		links: [...new Set(refs.flatMap((r) => [keyOf(r), r.id]))],
		votes: node.reactionGroups?.find((g) => g.content === 'THUMBS_UP')?.reactors.totalCount ?? 0
	};
}

const REL_MARK = /<!-- boardapp:rel (clones|is cloned by|causes|is caused by|duplicates|is duplicated by) \S+ \S+ -->/g;
const LINKS_BLOCK = /<!-- boardapp:links -->[\s\S]*?<!-- \/boardapp:links -->/;

/**
 * Link types of one hit for `linkType`: GitHub's blocking links (blocks, is blocked by) plus the app's clones and
 * causes links, which live as marker lines in the hidden links block of the issue body (see the app's webLinks.ts).
 * `parent` and `child` come from the item itself in the evaluator.
 */
export function linkTypesOf(node: { blockedBy?: { nodes: unknown[] }; blocking?: { nodes: unknown[] } } | undefined, body: string): string[] {
	const out = new Set<string>();
	if (node?.blocking?.nodes.some(Boolean)) out.add('blocks');
	if (node?.blockedBy?.nodes.some(Boolean)) out.add('is blocked by');
	const block = LINKS_BLOCK.exec(body)?.[0] ?? '';
	for (const m of block.matchAll(REL_MARK)) out.add(m[1]!);
	return [...out];
}

/** Repos whose milestones one search reads for the version functions (one REST call each). */
export const SEARCH_VERSION_REPOS = 10;

/**
 * Fix versions of the searched spaces for releasedVersions() and the other version functions: each space's
 * milestones grouped by title (as GET /spaces/:sid/versions does) with its `spaceKey`. Each repo is read once, at
 * most SEARCH_VERSION_REPOS of them; a repo GitHub refuses (or one past the cap) makes the result partial.
 */
export async function searchVersions(
	github: GitHub,
	spaces: { key: string; repos: RepoRow[] }[],
	readable: Set<string>
): Promise<{ versions: NonNullable<QueryContext['versions']>; partial: boolean }> {
	const want: RepoRow[] = [];
	const seen = new Set<string>();
	let partial = false;
	for (const s of spaces)
		for (const r of s.repos) {
			if (!readable.has(r.repo_full_name) || seen.has(r.repo_full_name)) continue;
			seen.add(r.repo_full_name);
			if (want.length >= SEARCH_VERSION_REPOS) partial = true;
			else want.push(r);
		}
	const lists = new Map<string, RestMilestone[]>();
	await mapLimit(want, 4, async (r) => {
		try {
			lists.set(r.repo_full_name, await github.rest<RestMilestone[]>('GET', `/repos/${r.repo_full_name}/milestones?state=all&per_page=100`));
		} catch (e) {
			if (e instanceof GitHubError && (e.status === 401 || e.status === 429 || e.code === 'rate_limited')) throw e;
			if (!(e instanceof GitHubError)) throw e;
			partial = true;
		}
	});
	const versions: NonNullable<QueryContext['versions']> = [];
	for (const s of spaces) {
		const all = s.repos.filter((r) => lists.has(r.repo_full_name)).map((repo) => ({ repo, list: lists.get(repo.repo_full_name)! }));
		for (const v of groupVersions(all)) versions.push({ title: v.title, state: v.state, dueOn: v.dueOn, spaceKey: s.key });
	}
	return { versions, partial };
}

/** Timeline events as query history: status names, logins and label names. */
export function historyFromTimeline(nodes: TimelineNode[]): HistoryEvent[] {
	const out: HistoryEvent[] = [];
	for (const n of nodes) {
		const base = { by: n.actor?.login ?? null, at: n.createdAt ?? '' };
		if (n.__typename === 'AssignedEvent' && n.assignee?.login) out.push({ ...base, field: 'assignee', from: null, to: n.assignee.login });
		else if (n.__typename === 'UnassignedEvent' && n.assignee?.login) out.push({ ...base, field: 'assignee', from: n.assignee.login, to: null });
		else if (n.__typename === 'LabeledEvent' && n.label?.name) out.push({ ...base, field: 'labels', from: null, to: n.label.name });
		else if (n.__typename === 'UnlabeledEvent' && n.label?.name) out.push({ ...base, field: 'labels', from: n.label.name, to: null });
		else if (n.__typename === 'ProjectV2ItemStatusChangedEvent') out.push({ ...base, field: 'status', from: n.previousStatus ?? null, to: n.status ?? null });
	}
	return out;
}

/* ---------- search (basic) ---------- */

const SEARCH_Q = DOCS.Search;

type SearchValues = GhValues & {
	project: { id: string };
	fieldValues: { nodes: { optionId?: string; name?: string; iterationId?: string; title?: string; field?: { id?: string; name?: string } }[] };
};

/** Input that is surely query syntax (operators or upper-case keywords); a syntax error in it is reported. */
export function looksLikeQuery(q: string): boolean {
	return /[=~<>]|!=|\b(AND|OR|NOT|IN|IS|ORDER\s+BY)\b/.test(q);
}

/** Keywords in any case (Jira's are case-insensitive): `type in (Bug, Task)`, `status was Done`, `status changed`. */
const LOOSE_QUERY = /\b(and|or|not|in|is|was|changed|order\s+by)\b/i;

/**
 * Parse `q` for search: `{ ast }` for query syntax, `{ text }` for plain words.
 * Operators or upper-case keywords make it a query, and a syntax error is a 400 with the error position in
 * `details`. Lower-case keywords make it a query only when it parses; otherwise it is plain words ("bug in login").
 */
export function parseSearch(q: string): { ast: QueryAst } | { text: string } {
	const sure = looksLikeQuery(q);
	if (!sure && !LOOSE_QUERY.test(q)) return { text: q };
	const r = parseQuery(q);
	if (r.ok) return { ast: r.ast };
	if (!sure) return { text: q };
	throw new HttpError(400, 'invalid_query', r.error.message, undefined, { start: r.error.start, end: r.error.end });
}
const FIELD_NAMES = { status: 'status', priority: 'priority', sprint: 'sprint', points: 'story points', due: 'due date' } as const;

/** Repos per GitHub search (qualifier limit). */
const REPOS_PER_SEARCH = 20;

/** Search cursor: `<repo group>:<GitHub cursor>`. */
export function decodeSearchCursor(c: string | undefined): { group: number; after: string | null } {
	if (!c) return { group: 0, after: null };
	const m = /^(\d+):(.*)$/.exec(c);
	if (!m) return { group: 0, after: c };
	return { group: Number(m[1]), after: m[2] || null };
}

/**
 * Spaces and repos the caller can read (REV-03): the Projects are checked with the caller's token
 * (as GET /spaces does) and so are the linked repos, so the query never names a repo the caller
 * cannot see, and nobody else's spaces leak into it.
 */
async function readableScope(c: Context<AppEnv>, session: Session, only?: Set<string>) {
	let rows = (await c.env.DB.prepare('select id, project_node_id, owner_login, owner_type, project_number, key, sync_mode from spaces order by created_at limit 300').all<SpaceRow>()).results;
	if (only) rows = rows.filter((r) => only.has(r.id));
	const github = gh(session);
	const readable: SpaceRow[] = [];
	for (let i = 0; i < rows.length; i += 100) {
		const chunk = rows.slice(i, i + 100);
		const d = await github.graphql<{ nodes: ({ id?: string } | null)[] }>(DOCS.Projects, { ids: chunk.map((r) => r.project_node_id) }, { allowPartial: true });
		chunk.forEach((r, j) => d.nodes?.[j]?.id && readable.push(r));
	}
	const repoRows = await mapLimit(readable, 6, (r) =>
		c.env.DB.prepare('select repo_node_id, repo_full_name, webhook_id from space_repos where space_id = ?1').bind(r.id).all<RepoRow>().then((x) => x.results)
	);
	const byId = new Map<string, string>();
	for (const r of repoRows.flat()) byId.set(r.repo_node_id, r.repo_full_name);
	const ids = [...byId.keys()];
	const repoNames: string[] = [];
	for (let i = 0; i < ids.length; i += 100) {
		const chunk = ids.slice(i, i + 100);
		const d = await github.graphql<{ nodes: ({ id?: string; nameWithOwner?: string } | null)[] }>(DOCS.ReposById, { ids: chunk }, { allowPartial: true });
		chunk.forEach((id, j) => {
			const n = d.nodes?.[j];
			if (n?.id) repoNames.push(n.nameWithOwner ?? byId.get(id)!);
		});
	}
	return { rows: readable, repoRows, repoNames: [...new Set(repoNames)].sort() };
}

implement('GET /search', async (c, { query, session }) => {
	const only = query.spaces ? new Set(query.spaces.split(',').map((x) => x.trim())) : undefined;
	const { rows, repoRows, repoNames } = await readableScope(c, session, only);
	if (!rows.length || !repoNames.length) return { results: [], cursor: null, partial: false };
	const byProject = new Map(rows.map((r, i) => [r.project_node_id, { row: r, repos: repoRows[i]! }]));
	// Query syntax: push what GitHub search can express, filter the rest after fetching.
	const parsed = parseSearch(query.q);
	// Extra reads only for what the query names (queryNeeds): none for a query without these pieces.
	const needs = 'ast' in parsed ? queryNeeds(parsed.ast) : { history: false, links: false, linkTypes: false, votes: false, views: false, versions: false, sprints: false };
	const groups: string[][] = [];
	for (let i = 0; i < repoNames.length; i += REPOS_PER_SEARCH) groups.push(repoNames.slice(i, i + REPOS_PER_SEARCH));
	let { group, after } = decodeSearchCursor(query.cursor);
	let partial = false;
	type SearchData = {
		search: {
			pageInfo: { hasNextPage: boolean; endCursor: string | null };
			nodes: (GhIssue & { __typename: string; body?: string; comments?: { nodes: { body: string }[] }; projectItems: { nodes: SearchValues[] } })[];
		};
	};
	let d: SearchData | null = null;
	let split: ReturnType<typeof toGitHubSearch> | null = null;
	// One repo group per request; a group GitHub refuses is skipped (partial) instead of failing the search.
	for (; group < groups.length; group++, after = null) {
		const repoQ = groups[group]!;
		split = 'ast' in parsed ? toGitHubSearch(parsed.ast, { repos: repoQ }) : null;
		const q = split ? split.q : `${'text' in parsed ? parsed.text : query.q} is:issue ${repoQ.map((n) => `repo:${n}`).join(' ')}`;
		try {
			d = await gh(session).graphql<SearchData>(SEARCH_Q, { q, after });
			break;
		} catch (e) {
			if (e instanceof GitHubError && (e.status === 401 || e.status === 429 || e.code === 'rate_limited')) throw e;
			if (!(e instanceof GitHubError)) throw e;
			partial = true;
		}
	}
	if (!d) return { results: [], cursor: null, partial };
	const nextCursor = d.search.pageInfo.hasNextPage && d.search.pageInfo.endCursor ? `${group}:${d.search.pageInfo.endCursor}` : group + 1 < groups.length ? `${group + 1}:` : null;
	const results: { spaceId: string; spaceKey: string; item: Item }[] = [];
	/** Same item with option and iteration names in place of ids, so the evaluator can match names without a space. */
	const named: Item[] = [];
	/** Space key settings per hit, to key its linked issues. */
	const keyCtx = new Map<string, { cfg: ReturnType<typeof defaultConfig>; keyRepos: ReturnType<typeof toKeyRepos> }>();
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
			const keyRepos = toKeyRepos(sp.repos);
			const item = toItem(cfg, keyRepos, n, pi);
			if (!keyCtx.has(item.id)) keyCtx.set(item.id, { cfg, keyRepos });
			results.push({ spaceId: sp.row.id, spaceKey: sp.row.key, item });
			type NamedValue = { optionId?: string; name?: string; iterationId?: string; title?: string };
			const nameOf = (id: string | null): NamedValue | null =>
				id ? ((pi.fieldValues.nodes as NamedValue[]).find((v) => v.optionId === id || v.iterationId === id) ?? null) : null;
			named.push({
				...item,
				statusId: nameOf(item.statusId)?.name ?? item.statusId,
				priorityId: nameOf(item.priorityId)?.name ?? item.priorityId,
				// With sprint states (sprint functions) the evaluator knows each sprint's id and title, so keep the id.
				sprintId: needs.sprints ? item.sprintId : (nameOf(item.sprintId)?.title ?? item.sprintId)
			});
		}
	}
	// The viewer's watches (D1) and each issue's text, for `watcher = currentUser()`, `description ~` and `comment ~`.
	const issueIds = [...new Set(results.map((r) => r.item.id))];
	const watched = new Set<string>();
	for (let i = 0; i < issueIds.length; i += 90) {
		const chunk = issueIds.slice(i, i + 90);
		const w = await c.env.DB.prepare(`select issue_node_id as id from watches where user_id = ?1 and issue_node_id in (${chunk.map((_, j) => `?${j + 2}`).join(',')})`)
			.bind(session.user.id, ...chunk)
			.all<{ id: string }>();
		for (const r of w.results ?? []) watched.add(r.id);
	}
	for (const r of results) r.item.watching = watched.has(r.item.id);
	for (const n of named) n.watching = watched.has(n.id);
	// The viewer's own view history (D1, item_views), for `lastViewed` and workItemHistory(); read only when named.
	let viewedById: Map<string, string> | null = null;
	if (needs.views && issueIds.length) {
		viewedById = new Map();
		for (let i = 0; i < issueIds.length; i += 90) {
			const chunk = issueIds.slice(i, i + 90);
			const v = await c.env.DB.prepare(`select issue_node_id as id, viewed_at as at from item_views where user_id = ?1 and issue_node_id in (${chunk.map((_, j) => `?${j + 2}`).join(',')})`)
				.bind(session.user.id, ...chunk)
				.all<{ id: string; at: string }>();
			for (const r of v.results ?? []) viewedById.set(r.id, r.at);
		}
	}
	const textById = new Map(d.search.nodes.map((n) => [n.id, { body: n.body ?? '', comments: (n.comments?.nodes ?? []).map((x) => x.body).join('\n') }]));
	// WAS, CHANGED and updatedBy(): the hits' last 100 timeline events, in batches of REPORT_BATCH (a search page
	// has at most 50 hits, so one GraphQL call).
	let historyById: Map<string, HistoryEvent[]> | null = null;
	if (needs.history && issueIds.length) {
		historyById = new Map();
		for (let i = 0; i < issueIds.length; i += REPORT_BATCH) {
			const h = await gh(session).graphql<{ nodes: ({ id?: string; timelineItems?: { nodes: TimelineNode[] } } | null)[] }>(DOCS.SearchHistory, { ids: issueIds.slice(i, i + REPORT_BATCH) }, { allowPartial: true });
			for (const n of h.nodes ?? []) if (n?.id) historyById.set(n.id, historyFromTimeline(n.timelineItems?.nodes ?? []));
		}
	}
	// `linked`, `votes` and `linkType`: one extra GraphQL call for the page's hits, only when the query names them.
	let linkInfo: Map<string, { links: string[]; votes: number; types: string[] }> | null = null;
	if ((needs.links || needs.votes || needs.linkTypes) && issueIds.length) {
		const h = await gh(session).graphql<{ nodes: ({ id?: string } & Parameters<typeof linksAndVotes>[0] | null)[] }>(DOCS.SearchLinks, { ids: issueIds }, { allowPartial: true });
		linkInfo = new Map();
		for (const n of h.nodes ?? []) {
			if (!n?.id) continue;
			const k = keyCtx.get(n.id);
			const lv = linksAndVotes(n, (r) => (k ? toRef(k.cfg, k.keyRepos, r).key : `${r.repository.nameWithOwner}#${r.number}`));
			linkInfo.set(n.id, { ...lv, types: linkTypesOf(n, textById.get(n.id)?.body ?? '') });
		}
	}
	// Version functions: the searched spaces' milestones (one REST call per repo, capped).
	let versions: NonNullable<QueryContext['versions']> | null = null;
	if (needs.versions) {
		const v = await searchVersions(gh(session), rows.map((r, i) => ({ key: r.key, repos: repoRows[i]! })), new Set(repoNames));
		versions = v.versions;
		if (v.partial) partial = true;
	}
	// Sprint functions: the sprint field and README config of the hits' Projects (one GraphQL call per 10 Projects).
	let sprintList: NonNullable<QueryContext['sprints']> | null = null;
	if (needs.sprints && results.length) {
		sprintList = [];
		const pids = [...new Set(results.map((r) => rows.find((x) => x.id === r.spaceId)?.project_node_id).filter((x): x is string => !!x))];
		for (let i = 0; i < pids.length; i += 10) {
			const d = await gh(session).graphql<{ nodes: (GhProject | null)[] }>(DOCS.SearchSprints, { ids: pids.slice(i, i + 10) }, { allowPartial: true });
			for (const p of d.nodes ?? []) {
				if (!p?.id) continue;
				try {
					sprintList.push(...sprints({ project: p, config: decodeConfig(p.readme) }).map((x) => ({ id: x.id, title: x.title, state: x.state, startDate: x.startDate })));
				} catch {
					partial = true; // a README the app cannot read: its sprints stay unknown
				}
			}
		}
	}
	let out = results;
	if (split && 'ast' in parsed) {
		try {
			const cq = compileAst(parsed.ast, {
				me: session.user.login,
				...(historyById ? { history: (id: string) => historyById!.get(id) ?? [] } : {}),
				...(linkInfo
					? { links: (id: string) => linkInfo!.get(id)?.links ?? [], votes: (id: string) => linkInfo!.get(id)?.votes ?? 0, linkTypes: (id: string) => linkInfo!.get(id)?.types ?? [] }
					: {}),
				...(viewedById ? { lastViewed: (id: string) => viewedById!.get(id) ?? null } : {}),
				...(versions ? { versions } : {}),
				...(sprintList ? { sprints: sprintList } : {}),
				descriptions: (it) => textById.get(it.id)?.body ?? '',
				comments: (it) => textById.get(it.id)?.comments ?? ''
			});
			const keep = results.map((r, i) => ({ r, n: named[i]! })).filter((x) => !split.postFilter || cq.filter(x.n));
			if (cq.compare) keep.sort((a, b) => cq.compare!(a.n, b.n));
			out = keep.map((x) => x.r);
		} catch (e) {
			if (e instanceof QueryError) throw new HttpError(400, 'invalid_query', e.message, undefined, { start: e.start, end: e.end });
			throw e;
		}
	}
	return { results: out, cursor: nextCursor, partial };
});
