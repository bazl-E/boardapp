/**
 * Incremental import of repo issues into the space's Project.
 *
 * Linking a repo to a GitHub Project does not add the repo's existing issues, and issues opened
 * later on github.com are not added either, so a fresh space looked empty. Every items load by a
 * user who can write the Project runs this import:
 *   1. per linked repo (skipped when its last import is under 30 seconds old), list issues with
 *      REST: the first time all open issues plus everything updated in the last 30 days, later
 *      only issues updated since the last import (minus 2 minutes of overlap); pull requests skipped;
 *   2. drop issues already among the listed Project items, then ask GitHub which of the rest
 *      already have an item in this Project (archived ones too, so they are not revived);
 *   3. add the missing ones (aliased `addProjectV2ItemById`, 20 per request) and set their Status:
 *      open issues get the board's first column status, closed issues the first done status.
 *
 * Budget: the items load already used up to 11 subrequests; the import stays within
 * `IMPORT_BUDGET` more and adds at most `MAX_IMPORT` issues per call. A repo whose work did not
 * finish keeps its old `last_import_at`, so the next load continues where this one stopped
 * (issues added meanwhile are in the Project and are skipped).
 */
import type { Item } from '@boardapp/shared/domain';
import type { Context } from 'hono';
import { itemsHint } from './ctx';
import type { AppEnv, Session } from './env';
import { GitHubError, errorFromResponse } from './github';
import { addFieldWrite, MutationBuilder } from './gql';
import { DOCS } from './gql-docs';
import { permissionOf, statuses, toItem, type GhIssue, type GhValues, type SpaceCtx } from './space';

export const THROTTLE_MS = 30_000;
export const OVERLAP_MS = 2 * 60_000;
export const FIRST_WINDOW_MS = 30 * 86_400_000;
/** Issues added per call (20 per mutation request: 2 add requests and 2 status requests). */
export const MAX_IMPORT = 40;
/** REST pages read per listing (100 issues each). */
export const MAX_PAGES_PER_LISTING = 5;
/** Subrequests the import may use on top of the items listing (which uses at most 11). */
export const IMPORT_BUDGET = 30;
const BATCH = 20;
/** Subrequests kept back for the existence check, adds and status writes. */
const WRITE_RESERVE = 1 + 2 * Math.ceil(MAX_IMPORT / BATCH);

interface RestIssue {
	node_id: string;
	number: number;
	state: 'open' | 'closed';
	updated_at: string;
	pull_request?: unknown;
}

interface RepoState {
	repoId: string;
	fullName: string;
	/** Start time of this run, written as `last_import_at` when the repo's work all finished. */
	startedAt: string;
	done: boolean;
}

export interface ImportResult {
	/** Items added to the Project in this call, ready to append to the listing. */
	items: Item[];
	/** Repos whose import is not finished yet (continues on the next call). */
	pending: number;
}

/** Aliased `addProjectV2ItemById` (dynamic document; validated in import.test.ts). */
export function addItemById(mb: MutationBuilder, alias: string, projectId: string, contentId: string): void {
	mb.add(alias, `addProjectV2ItemById(input: { projectId: ${mb.v('ID!', projectId)}, contentId: ${mb.v('ID!', contentId)} }) { item { id } }`);
}

/** Status for a newly imported issue: board's first column (or first to-do), or the first done status. */
export function importStatus(s: Pick<SpaceCtx, 'project' | 'config'>, state: 'OPEN' | 'CLOSED'): string | null {
	const all = statuses(s);
	if (state === 'CLOSED') return all.find((o) => o.category === 'done')?.id ?? null;
	const first = s.config.boards[0]?.columns[0]?.statuses[0];
	if (first && all.some((o) => o.id === first)) return first;
	return all.find((o) => o.category === 'todo')?.id ?? all[0]?.id ?? null;
}

/** Next page URL from a `Link` header, or null. */
function nextLink(link: string | null): string | null {
	if (!link) return null;
	const m = /<([^>]+)>;\s*rel="next"/.exec(link);
	return m ? m[1]! : null;
}

/**
 * Import missing repo issues into the Project. Never throws: a failure leaves `last_import_at`
 * as it was and the listing is returned without imported items.
 * `existing` are the issue node ids already listed; `nextPosition` the position of the first new
 * item (or -1 when unknown).
 */
export async function importRepoIssues(
	c: Context<AppEnv>,
	session: Session,
	s: SpaceCtx,
	existing: Iterable<string>,
	nextPosition = -1,
	now = Date.now()
): Promise<ImportResult> {
	const out: ImportResult = { items: [], pending: 0 };
	if (permissionOf(s.project, session) === 'read' || !s.repos.length) return out;
	try {
		return await run(c, session, s, new Set(existing), nextPosition, now);
	} catch (e) {
		console.warn('import failed', e instanceof GitHubError ? `${e.status} ${e.code}` : String(e));
		return out;
	}
}

async function run(c: Context<AppEnv>, session: Session, s: SpaceCtx, existing: Set<string>, nextPosition: number, now: number): Promise<ImportResult> {
	const db = c.env.DB;
	const sid = s.row.id;
	const rows = await db.prepare('select repo_node_id, last_import_at from repo_sync where space_id = ?1').bind(sid).all<{ repo_node_id: string; last_import_at: string | null }>();
	const last = new Map(rows.results.map((r) => [r.repo_node_id, r.last_import_at]));

	let budget = IMPORT_BUDGET - WRITE_RESERVE;
	const states: RepoState[] = [];
	/** Candidates by node id, newest first per repo. */
	const candidates: { issue: RestIssue; repo: RepoState }[] = [];
	const seen = new Set<string>();
	let skipped = 0;

	for (const r of s.repos) {
		const prev = last.get(r.repo_node_id) ?? null;
		if (prev && now - Date.parse(prev) < THROTTLE_MS) continue;
		const startedAt = new Date(now).toISOString();
		const listings = prev
			? [`state=all&since=${encodeURIComponent(new Date(Date.parse(prev) - OVERLAP_MS).toISOString())}`]
			: [`state=open`, `state=all&since=${encodeURIComponent(new Date(now - FIRST_WINDOW_MS).toISOString())}`];
		if (budget < listings.length) {
			skipped++;
			continue;
		}
		const st: RepoState = { repoId: r.repo_node_id, fullName: r.repo_full_name, startedAt, done: true };
		for (const q of listings) {
			let url: string | null = `/repos/${r.repo_full_name}/issues?${q}&per_page=100&sort=updated`;
			for (let page = 0; url && page < MAX_PAGES_PER_LISTING; page++) {
				if (budget <= 0) {
					st.done = false;
					break;
				}
				budget--;
				const res = await s.github.raw('GET', url);
				if (!res.ok) throw await errorFromResponse(res);
				const list = (await res.json()) as RestIssue[];
				for (const i of list) {
					if (i.pull_request || !i.node_id || existing.has(i.node_id) || seen.has(i.node_id)) continue;
					seen.add(i.node_id);
					candidates.push({ issue: i, repo: st });
				}
				url = nextLink(res.headers.get('link'));
				// More pages than MAX_PAGES_PER_LISTING: the newest are imported, older ones are left (no endless relisting).
			}
		}
		states.push(st);
	}
	// Which candidates already have an item in this Project (archived included)?
	const toCheck = candidates.slice(0, 100);
	for (const x of candidates.slice(100)) x.repo.done = false;
	const issues = new Map<string, GhIssue>();
	if (toCheck.length) {
		const d = await s.github.graphql<{ nodes: (GhIssue | null)[] }>(DOCS.IssuesByIds, { iids: toCheck.map((x) => x.issue.node_id) }, { allowPartial: true });
		for (const n of d.nodes ?? []) if (n?.id) issues.set(n.id, n);
	}
	const missing = toCheck.filter((x) => {
		const g = issues.get(x.issue.node_id);
		if (!g) return false; // not readable as an issue: nothing to add
		return !g.projectItems?.nodes.some((pi) => pi.project.id === s.project.id);
	});
	for (const x of missing.slice(MAX_IMPORT)) x.repo.done = false;
	const work = missing.slice(0, MAX_IMPORT);

	const added: { issue: GhIssue; itemId: string; status: string | null }[] = [];
	for (let i = 0; i < work.length; i += BATCH) {
		const chunk = work.slice(i, i + BATCH);
		const mb = new MutationBuilder();
		chunk.forEach((x, k) => addItemById(mb, `a${k}`, s.project.id, x.issue.node_id));
		const d = await s.github.graphql<Record<string, { item?: { id: string } } | null>>(mb.build('ImportAdd'), mb.vars, { allowPartial: true });
		const got: typeof added = [];
		chunk.forEach((x, k) => {
			const id = d[`a${k}`]?.item?.id;
			if (!id) {
				x.repo.done = false;
				return;
			}
			const g = issues.get(x.issue.node_id)!;
			got.push({ issue: g, itemId: id, status: importStatus(s, g.state) });
		});
		const sets = got.filter((g) => g.status);
		if (sets.length && s.config.fields.status) {
			const sb = new MutationBuilder();
			sets.forEach((g, k) => addFieldWrite(sb, `s${k}`, s.config, s.project.id, g.itemId, { field: 'status', value: g.status! }));
			const r = await s.github.graphql<Record<string, unknown> & { __errors?: { path?: (string | number)[] }[] }>(sb.build('ImportStatus'), sb.vars, { allowPartial: true });
			const failed = new Set((r.__errors ?? []).map((e) => String(e.path?.[0] ?? '')));
			sets.forEach((g, k) => {
				if (failed.has(`s${k}`) || !r[`s${k}`]) g.status = null;
			});
		}
		added.push(...got);
	}

	// Record finished repos only after their work succeeded.
	const finished = states.filter((x) => x.done);
	if (finished.length) {
		await db.batch(
			finished.map((x) =>
				db
					.prepare('insert into repo_sync (space_id, repo_node_id, last_import_at) values (?1, ?2, ?3) on conflict (space_id, repo_node_id) do update set last_import_at = excluded.last_import_at')
					.bind(sid, x.repoId, x.startedAt)
			)
		);
	}

	const items = added.map((a, k) => {
		const values: GhValues = {
			id: a.itemId,
			isArchived: false,
			fieldValues: { nodes: a.status ? [{ __typename: 'ProjectV2ItemFieldSingleSelectValue', optionId: a.status, field: { id: s.config.fields.status } }] : [] }
		};
		return toItem(s.config, s.keyRepos, a.issue, values, nextPosition < 0 ? -1 : nextPosition + k);
	});
	itemsHint(c, sid, session, items.map((i) => i.id));
	return { items, pending: skipped + states.filter((x) => !x.done).length };
}
