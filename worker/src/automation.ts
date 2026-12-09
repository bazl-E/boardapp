/**
 * Development automation (space settings, Automation): pull request rules and smart commits.
 *
 * - "Pull request opened: move to <status>" and "pull request merged: move to <status>" (config.automation),
 *   for issues the PR closes ("Fixes #12", "closes acme/web#12" in its title or body).
 * - Smart commits (config.smartCommits) from push webhooks: `APP-12 #comment Looks good`, `APP-12 #done`,
 *   `APP-12 #in-progress` (any status, by its name in lower case with dashes).
 *
 * Webhook deliveries have no signed-in user, so they act with the space creator's most recent live session
 * token (the person who set the space up and its webhooks). Without one the delivery only sends live hints.
 */
import { parseKey } from '@boardapp/shared/keys';
import type { StatusOption } from '@boardapp/shared/domain';
import type { Context } from 'hono';
import { decryptString } from './crypto';
import type { AppEnv, Env, Session } from './env';
import { categoryOf, loadSpace, projectItemOf, statuses, toItem, type SpaceCtx } from './space';
import { DOCS } from './gql-docs';
import { settleStatus, writeField } from './handlers/items';
import { transitionError } from './workflowGuard';

/* ---------- pure parsing ---------- */

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+((?:[\w.-]+\/[\w.-]+)?#\d+)/gi;

/** Issues a PR says it closes: `{ repo: 'owner/name' | null, number }` (null repo = the PR's own repo). */
export function closingRefs(text: string): { repo: string | null; number: number }[] {
	const out = new Map<string, { repo: string | null; number: number }>();
	for (const m of text.matchAll(CLOSING)) {
		const [repo, n] = m[1]!.includes('#') ? m[1]!.split('#') : [null, m[1]];
		const r = { repo: repo ? repo : null, number: Number(n) };
		out.set(`${r.repo ?? ''}#${r.number}`, r);
	}
	return [...out.values()];
}

/** A status name as a smart commit command: "In Progress" is `in-progress`. */
export const statusSlug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export interface SmartCommit {
	key: string;
	comment?: string;
	statusSlug?: string;
}

/** Smart commit commands in a commit message for this space key. One entry per key mentioned with a command. */
export function parseSmartCommits(message: string, spaceKey: string): SmartCommit[] {
	const out: SmartCommit[] = [];
	const keyRe = new RegExp(`\\b(${spaceKey}-(?:[A-Za-z0-9._-]+-)?\\d+)\\b`, 'gi');
	for (const line of message.split('\n')) {
		const keys = [...line.matchAll(keyRe)].map((m) => m[1]!.toUpperCase());
		if (!keys.length) continue;
		const cmds = [...line.matchAll(/#([a-z][a-z0-9-]*)(?:\s+((?:(?!#[a-z]).)*))?/gi)];
		for (const key of keys) {
			const sc: SmartCommit = { key };
			for (const c of cmds) {
				const word = c[1]!.toLowerCase();
				if (word === 'comment') {
					const text = (c[2] ?? '').trim();
					if (text) sc.comment = text;
				} else if (word !== 'time') sc.statusSlug = word;
			}
			if (sc.comment || sc.statusSlug) out.push(sc);
		}
	}
	return out;
}

export function statusForSlug(list: StatusOption[], slug: string): StatusOption | undefined {
	return list.find((o) => statusSlug(o.name) === slug);
}

/* ---------- acting ---------- */

/** The space creator's most recent live session, for webhook-driven writes. */
export async function creatorSession(env: Env, spaceId: string): Promise<Session | null> {
	const row = await env.DB.prepare(
		`select s.id, s.token_ciphertext, s.scopes, s.expires_at, s.last_seen_at, s.token_expires_at,
		        u.id as user_id, u.github_id, u.login, u.name, u.avatar_url
		   from spaces sp join sessions s on s.user_id = sp.created_by join users u on u.id = s.user_id
		  where sp.id = ?1 and s.revoked_at is null and s.expires_at > ?2
		    and (s.token_expires_at is null or s.token_expires_at > ?2)
		  order by s.last_seen_at desc limit 1`
	)
		.bind(spaceId, new Date().toISOString())
		.first<{ id: string; token_ciphertext: string; scopes: string; expires_at: string; last_seen_at: string; user_id: string; github_id: number; login: string; name: string | null; avatar_url: string | null }>();
	if (!row) return null;
	try {
		const token = await decryptString(row.token_ciphertext, env.SESSION_KEY);
		return {
			id: row.id,
			user: { id: row.user_id, githubId: row.github_id, login: row.login, name: row.name, avatarUrl: row.avatar_url },
			token,
			scopes: row.scopes ? row.scopes.split(',').map((x) => x.trim()) : [],
			expiresAt: row.expires_at,
			lastSeenAt: row.last_seen_at
		};
	} catch {
		return null;
	}
}

/**
 * Move issues to a status: skips items already there, items that would move backwards out of done when
 * `forwardOnly`, and moves the workflow does not allow. Returns the issue ids moved.
 */
export async function moveIssues(s: SpaceCtx, issueIds: string[], statusId: string, forwardOnly = true): Promise<string[]> {
	if (!statuses(s).some((o) => o.id === statusId)) return [];
	const moved: string[] = [];
	for (const id of issueIds) {
		const issue = s.issues[id];
		const pi = issue ? projectItemOf(s, issue) : null;
		if (!issue || !pi) continue;
		const item = toItem(s.config, s.keyRepos, issue, pi);
		if (item.statusId === statusId) continue;
		if (forwardOnly && categoryOf(s, item.statusId) === 'done') continue;
		if (transitionError(s, item.type, item.statusId, statusId)) continue;
		const change = await writeField(s, issue, pi, { field: 'status', value: statusId });
		await settleStatus(s, id, statusId, !!change);
		moved.push(id);
	}
	return moved;
}

/** Issue node ids for `owner/name#number` refs, aligned with `refs` (null: not found or not a space repo). One call each, at most `limit`. */
export async function resolveRefs(s: SpaceCtx, refs: { repo: string; number: number }[], limit = 10): Promise<(string | null)[]> {
	const ids: (string | null)[] = [];
	for (const r of refs.slice(0, limit)) {
		if (!s.repos.some((x) => x.repo_full_name.toLowerCase() === r.repo.toLowerCase())) {
			ids.push(null);
			continue;
		}
		const [owner, name] = r.repo.split('/');
		const d = await s.github.graphql<{ repository: { issue: { id: string } | null } | null }>(DOCS.IssueIdByNumber, { owner, name, n: r.number }, { allowPartial: true });
		ids.push(d.repository?.issue?.id ?? null);
	}
	return ids;
}
const present = (ids: (string | null)[]) => [...new Set(ids.filter((x): x is string => !!x))];

/* ---------- webhook entry points ---------- */

interface PrPayload {
	action?: string;
	repository?: { full_name?: string };
	pull_request?: { title?: string; body?: string | null; merged?: boolean; draft?: boolean; html_url?: string; number?: number };
}

/** `pull_request` delivery: apply the space's PR rules. */
export async function applyPullRequest(c: Context<AppEnv>, spaceId: string, p: PrPayload): Promise<string[]> {
	const pr = p.pull_request;
	const repo = p.repository?.full_name;
	if (!pr || !repo) return [];
	const kind = p.action === 'closed' && pr.merged ? 'merged' : ['opened', 'reopened', 'ready_for_review'].includes(p.action ?? '') && !pr.draft ? 'opened' : null;
	if (!kind) return [];
	const session = await creatorSession(c.env, spaceId);
	if (!session) return [];
	const refs = closingRefs(`${pr.title ?? ''}\n${pr.body ?? ''}`).map((r) => ({ repo: r.repo ?? repo, number: r.number }));
	if (!refs.length) return [];
	let s = await loadSpace(c, session, spaceId);
	const target = kind === 'merged' ? s.config.automation.prMerged : s.config.automation.prOpened;
	if (!target) return [];
	const ids = present(await resolveRefs(s, refs));
	if (!ids.length) return [];
	s = await loadSpace(c, session, spaceId, ids);
	return moveIssues(s, ids, target, true);
}

interface PushPayload {
	repository?: { full_name?: string };
	commits?: { id: string; message: string; author?: { username?: string; name?: string } }[];
}

/** `push` delivery: smart commits. At most 20 commands per push (subrequest budget). */
export async function applySmartCommits(c: Context<AppEnv>, spaceId: string, p: PushPayload): Promise<{ comments: number; moved: string[] }> {
	const repo = p.repository?.full_name;
	const res = { comments: 0, moved: [] as string[] };
	if (!repo || !p.commits?.length) return res;
	const keyRow = await c.env.DB.prepare('select key from spaces where id = ?1').bind(spaceId).first<{ key: string }>();
	if (!keyRow) return res;
	const cmds = p.commits.flatMap((cm) => parseSmartCommits(cm.message, keyRow.key).map((x) => ({ ...x, sha: cm.id, by: cm.author?.username ?? cm.author?.name ?? 'someone' }))).slice(0, 20);
	if (!cmds.length) return res;
	const session = await creatorSession(c.env, spaceId);
	if (!session) return res;
	let s = await loadSpace(c, session, spaceId);
	if (!s.config.smartCommits) return res;
	const refs = cmds.map((x) => {
		const k = parseKey(x.key)!;
		const r = k.repoName ? s.repos.find((y) => y.repo_full_name.split('/')[1]!.toLowerCase() === k.repoName!.toLowerCase())?.repo_full_name : (s.repos.length === 1 ? s.repos[0]!.repo_full_name : repo);
		return { ...x, repo: r ?? repo, number: k.number };
	});
	const ids = await resolveRefs(s, refs, 20);
	if (!present(ids).length) return res;
	s = await loadSpace(c, session, spaceId, present(ids));
	const list = statuses(s);
	for (const [i, cmd] of refs.entries()) {
		const id = ids[i];
		if (!id) continue;
		const issue = s.issues[id];
		if (!issue) continue;
		if (cmd.comment) {
			await s.github.rest('POST', `/repos/${issue.repository.nameWithOwner}/issues/${issue.number}/comments`, { body: `${cmd.comment}\n\n_From commit ${cmd.sha.slice(0, 7)} by ${cmd.by}._` });
			res.comments++;
		}
		const st = cmd.statusSlug ? statusForSlug(list, cmd.statusSlug) : undefined;
		if (st) res.moved.push(...(await moveIssues(s, [id], st.id, false)));
	}
	return res;
}

/* ---------- poll mode ---------- */

/** Most moves one changes poll makes (each move is two or three subrequests). */
export const POLL_MOVES = 4;

type PrState = { state: 'OPEN' | 'CLOSED' | 'MERGED'; merged: boolean; isDraft: boolean };

/** The status a PR rule asks for, from the linked PR states: merged wins over open. */
export function prRuleTarget(prs: PrState[], rules: { prOpened: string | null; prMerged: string | null }): string | null {
	if (rules.prMerged && prs.some((p) => p.merged || p.state === 'MERGED')) return rules.prMerged;
	if (rules.prOpened && prs.some((p) => p.state === 'OPEN' && !p.isDraft)) return rules.prOpened;
	return null;
}

/**
 * Changes poll for spaces without webhooks: for the changed issues in to-do and in-progress statuses, read the
 * states of the PRs that close them and apply the PR rules. Budget: one load, one PR read, POLL_MOVES moves.
 */
export async function applyPrRulesOnPoll(c: Context<AppEnv>, session: Session, spaceId: string, changedIds: string[]): Promise<string[]> {
	if (!changedIds.length) return [];
	const s = await loadSpace(c, session, spaceId, changedIds.slice(0, 20));
	const rules = s.config.automation;
	if (!rules.prOpened && !rules.prMerged) return [];
	const open = changedIds.filter((id) => {
		const issue = s.issues[id];
		const pi = issue ? projectItemOf(s, issue) : null;
		if (!issue || !pi) return false;
		const cat = categoryOf(s, toItem(s.config, s.keyRepos, issue, pi).statusId);
		return cat === 'todo' || cat === 'inprogress';
	});
	if (!open.length) return [];
	const d = await s.github.graphql<{ nodes: ({ id?: string; closedByPullRequestsReferences?: { nodes: (PrState | null)[] } } | null)[] }>(DOCS.LinkedPrStates, { ids: open }, { allowPartial: true });
	const moved: string[] = [];
	let budget = POLL_MOVES;
	for (const n of d.nodes ?? []) {
		if (!n?.id || budget <= 0) continue;
		const target = prRuleTarget((n.closedByPullRequestsReferences?.nodes ?? []).filter((x): x is PrState => !!x), rules);
		if (!target) continue;
		const done = await moveIssues(s, [n.id], target, true);
		if (done.length) budget--;
		moved.push(...done);
	}
	return moved;
}
