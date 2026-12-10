import { decodeConfig, encodeConfig, ConfigError, bumpRev, MAX_README_CHARS, pruneConfig } from '@boardapp/shared/config';
import { SpaceConfig } from '@boardapp/shared/domain';
import type { Item, ItemRef, Priority, Repo, Sprint, StatusCategory, StatusOption, Space, ViewerPermission } from '@boardapp/shared/domain';
import type { IterationField, OptionColor, SelectOption } from '@boardapp/shared/fieldOptions';
import { itemKey, type KeyRepo } from '@boardapp/shared/keys';
import { parseCover } from '@boardapp/shared/cover';
import type { Context } from 'hono';
import type { AppEnv, Session } from './env';
import { HttpError, notFound } from './errors';
import type { GitHub } from './github';
import { gh } from './ctx';
import { DOCS } from './gql-docs';

/* ---------------- GraphQL fragments (defined in gql-docs.ts) ---------------- */

export { FIELDS_F, ISSUE_F, ISSUE_WITH_ITEMS, PROJECT_F, VALUES_F } from './gql-docs';

/* ---------------- GitHub shapes ---------------- */

export interface GhField {
	__typename: string;
	id: string;
	name: string;
	dataType: string;
	options?: { id: string; name: string; color: string; description: string }[];
	configuration?: {
		duration: number;
		startDay: number;
		iterations: { id: string; title: string; startDate: string; duration: number }[];
		completedIterations: { id: string; title: string; startDate: string; duration: number }[];
	};
}
export interface GhRepo {
	id: string;
	name: string;
	nameWithOwner: string;
	isPrivate: boolean;
	viewerPermission: Repo['viewerPermission'];
	owner: { login: string };
}
export interface GhProject {
	id: string;
	number: number;
	title: string;
	url: string;
	readme: string | null;
	viewerCanUpdate: boolean;
	owner: { __typename: 'User' | 'Organization'; id: string; login: string };
	fields: { nodes: GhField[] };
	repositories: { nodes: GhRepo[] };
}
export interface GhIssue {
	id: string;
	number: number;
	title: string;
	state: 'OPEN' | 'CLOSED';
	stateReason: Item['stateReason'];
	updatedAt: string;
	createdAt?: string;
	closedAt?: string | null;
	/** Read for the card cover marker only (Item.cover); the body itself is not part of an Item. */
	body?: string | null;
	author?: { login: string; avatarUrl: string | null } | null;
	repository: { id: string; name: string; nameWithOwner: string };
	issueType: { name: string } | null;
	assignees: { nodes: { id: string; login: string; name: string | null; avatarUrl: string | null }[] };
	labels: { nodes: { name: string; color: string; description: string | null }[] };
	milestone: { title: string } | null;
	parent: { id: string } | null;
	subIssuesSummary: { total: number; completed: number } | null;
	projectItems?: { nodes: (GhValues & { project: { id: string } })[] };
}
export interface GhValues {
	id: string;
	isArchived?: boolean;
	fieldValues: {
		nodes: { __typename: string; optionId?: string; iterationId?: string; number?: number; date?: string; text?: string; field?: { id?: string; dataType?: string } }[];
	};
}

/* ---------------- space context ---------------- */

export interface SpaceRow {
	id: string;
	project_node_id: string;
	owner_login: string;
	owner_type: 'User' | 'Organization';
	project_number: number;
	key: string;
	sync_mode: 'poll' | 'webhook';
}
export interface RepoRow {
	repo_node_id: string;
	repo_full_name: string;
	webhook_id: number | null;
}

export interface SpaceCtx {
	row: SpaceRow;
	project: GhProject;
	config: SpaceConfig;
	repos: RepoRow[];
	keyRepos: KeyRepo[];
	github: GitHub;
	session: Session;
	/** Extra issues requested with the load (by node id). */
	issues: Record<string, GhIssue | null>;
}

export async function getSpaceRow(c: Context<AppEnv>, sid: string): Promise<{ row: SpaceRow; repos: RepoRow[] }> {
	const row = await c.env.DB.prepare('select id, project_node_id, owner_login, owner_type, project_number, key, sync_mode from spaces where id = ?1')
		.bind(sid)
		.first<SpaceRow>();
	if (!row) throw notFound('Space not found');
	const repos = await c.env.DB.prepare('select repo_node_id, repo_full_name, webhook_id from space_repos where space_id = ?1 order by created_at, repo_full_name')
		.bind(sid)
		.all<RepoRow>();
	return { row, repos: repos.results };
}

export function toKeyRepos(repos: RepoRow[]): KeyRepo[] {
	return repos.map((r) => ({ id: r.repo_node_id, name: r.repo_full_name.split('/')[1] ?? r.repo_full_name }));
}

const PROJECT_Q = DOCS.Space;

/**
 * Load a space: our row, the Project (fields, README config, repos) and optionally some issues,
 * in one GraphQL request. A Project the user cannot read is a 404.
 */
export async function loadSpace(c: Context<AppEnv>, session: Session, sid: string, iids: string[] = []): Promise<SpaceCtx> {
	const { row, repos } = await getSpaceRow(c, sid);
	const github = gh(session);
	const data = await github.graphql<{ project: GhProject | null; issues: (GhIssue | null)[] }>(PROJECT_Q, { pid: row.project_node_id, iids }, { allowPartial: true });
	if (!data.project?.id) throw notFound('You cannot open this space on GitHub, or the Project was deleted');
	let config: SpaceConfig;
	try {
		config = decodeConfig(data.project.readme);
	} catch (e) {
		if (e instanceof ConfigError) throw new HttpError(409, 'config_' + e.code, e.message);
		throw e;
	}
	const issues: Record<string, GhIssue | null> = {};
	iids.forEach((id, i) => (issues[id] = data.issues?.[i]?.id ? data.issues[i]! : null));
	return { row, project: data.project, config, repos, keyRepos: toKeyRepos(repos), github, session, issues };
}

export function requireIssue(s: SpaceCtx, iid: string): GhIssue {
	const i = s.issues[iid];
	if (!i) throw notFound('Item not found');
	return i;
}

/** This space's Project item for an issue, or null when the issue is not in the Project. */
export function projectItemOf(s: SpaceCtx, issue: GhIssue): GhValues | null {
	return issue.projectItems?.nodes.find((n) => n.project.id === s.project.id) ?? null;
}

export function requireProjectItem(s: SpaceCtx, issue: GhIssue): GhValues {
	const pi = projectItemOf(s, issue);
	if (!pi) throw new HttpError(404, 'not_in_space', 'This issue is not in the space');
	return pi;
}

/* ---------------- fields ---------------- */

export function fieldById(p: GhProject, id: string): GhField | undefined {
	return p.fields.nodes.find((f) => f.id === id);
}
export function fieldByName(p: GhProject, name: string, dataType?: string): GhField | undefined {
	return p.fields.nodes.find((f) => f.name?.toLowerCase() === name.toLowerCase() && (!dataType || f.dataType === dataType));
}

export function selectOptions(f: GhField | undefined): SelectOption[] {
	return (f?.options ?? []).map((o) => ({ id: o.id, name: o.name, color: o.color as OptionColor, description: o.description ?? '' }));
}

/** Iteration field read, in the shape shared/fieldOptions expects. */
export function iterationField(f: GhField | undefined): IterationField {
	const cfg = f?.configuration;
	const iterations = cfg?.iterations ?? [];
	const completed = cfg?.completedIterations ?? [];
	const first = [...completed, ...iterations].map((i) => i.startDate).sort()[0];
	return {
		startDate: first ?? new Date().toISOString().slice(0, 10),
		duration: cfg?.duration ?? 14,
		iterations,
		completedIterations: completed
	};
}

export function guessCategory(name: string): StatusCategory {
	const n = name.toLowerCase();
	if (/\b(done|closed|released|resolved|complete|completed|shipped)\b/.test(n)) return 'done';
	if (/(progress|review|testing|doing|qa|verify|blocked)/.test(n)) return 'inprogress';
	return 'todo';
}

export function statuses(s: { project: GhProject; config: SpaceConfig }): StatusOption[] {
	return selectOptions(fieldById(s.project, s.config.fields.status)).map((o) => ({
		...o,
		category: s.config.statusMeta[o.id]?.category ?? guessCategory(o.name)
	}));
}
export function priorities(s: { project: GhProject; config: SpaceConfig }): Priority[] {
	return selectOptions(fieldById(s.project, s.config.fields.priority));
}
export function sprints(s: { project: GhProject; config: SpaceConfig }): Sprint[] {
	const f = iterationField(fieldById(s.project, s.config.fields.sprint));
	const completedIds = new Set(f.completedIterations.map((i) => i.id));
	return [...f.completedIterations, ...f.iterations]
		.sort((a, b) => a.startDate.localeCompare(b.startDate))
		.map((i) => {
			const meta = s.config.sprints[i.id];
			return {
				id: i.id,
				title: i.title,
				startDate: i.startDate,
				duration: i.duration,
				state: meta?.state ?? (completedIds.has(i.id) ? 'closed' : 'future'),
				goal: meta?.goal ?? null,
				completedAt: meta?.completedAt ?? null,
				...(meta?.auto ? { auto: true } : {}),
				...(meta?.startAt ? { startAt: meta.startAt } : {}),
				...(meta?.endAt ? { endAt: meta.endAt } : {}),
				...(meta?.committed ? { committed: meta.committed } : {})
			};
		});
}

export function categoryOf(s: SpaceCtx, optionId: string | null): StatusCategory | null {
	if (!optionId) return null;
	const st = statuses(s).find((o) => o.id === optionId);
	return st ? st.category : null;
}

export function permissionOf(p: GhProject, session: Session): ViewerPermission {
	if (!p.viewerCanUpdate) return 'read';
	if (p.owner.__typename === 'User' && p.owner.login.toLowerCase() === session.user.login.toLowerCase()) return 'admin';
	if (p.repositories.nodes.some((r) => r.viewerPermission === 'ADMIN')) return 'admin';
	return 'write';
}

export function toSpace(row: SpaceRow, name: string, url?: string): Space {
	return {
		id: row.id,
		projectId: row.project_node_id,
		ownerLogin: row.owner_login,
		ownerType: row.owner_type,
		projectNumber: row.project_number,
		key: row.key,
		name,
		syncMode: row.sync_mode,
		url
	};
}

export function toRepo(r: GhRepo): Repo {
	return {
		id: r.id,
		owner: r.owner.login,
		name: r.name,
		fullName: r.nameWithOwner,
		private: r.isPrivate,
		viewerPermission: r.viewerPermission ?? null
	};
}

/* ---------------- items ---------------- */

const TYPE_LABEL = /^type:(.+)$/i;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Hybrid work types: a `type:` label wins over the native issue type; an issue with neither is a Task. */
export function typeOf(issue: GhIssue): string | null {
	const l = issue.labels.nodes.find((x) => TYPE_LABEL.test(x.name));
	if (l) return cap(TYPE_LABEL.exec(l.name)![1]!);
	return issue.issueType?.name ?? 'Task';
}

/** Build an Item from GraphQL data (minimal processing). `position` is -1 when unknown. */
export function toItem(cfg: SpaceConfig, keyRepos: KeyRepo[], issue: GhIssue, values: GhValues, position = -1): Item {
	const f = cfg.fields;
	let statusId: string | null = null,
		priorityId: string | null = null,
		sprintId: string | null = null,
		points: number | null = null,
		dueDate: string | null = null;
	let custom: Record<string, string | number> | undefined;
	for (const v of values.fieldValues.nodes) {
		const fid = v.field?.id;
		if (!fid) continue;
		if (fid === f.status) statusId = v.optionId ?? null;
		else if (fid === f.priority) priorityId = v.optionId ?? null;
		else if (fid === f.sprint) sprintId = v.iterationId ?? null;
		else if (fid === f.points) points = v.number ?? null;
		else if (fid === f.due) dueDate = v.date ? v.date.slice(0, 10) : null;
		else {
			// Custom fields we did not create. Text values only from TEXT fields (Title and the like are text values too).
			const val = v.optionId ?? v.iterationId ?? v.number ?? (v.date ? v.date.slice(0, 10) : undefined) ?? (v.field?.dataType === 'TEXT' ? v.text : undefined);
			if (val !== undefined) (custom ??= {})[fid] = val;
		}
	}
	const labels = issue.labels.nodes.map((l) => ({ name: l.name, color: l.color, description: l.description }));
	const cover = issue.body ? parseCover(issue.body) : null;
	return {
		id: issue.id,
		projectItemId: values.id,
		repo: issue.repository.id,
		repoName: issue.repository.nameWithOwner,
		number: issue.number,
		key: itemKey(cfg.key, keyRepos, issue.repository.id, issue.number),
		title: issue.title,
		type: typeOf(issue),
		statusId,
		priorityId,
		sprintId,
		points,
		dueDate,
		assignees: issue.assignees.nodes.map((a) => ({ nodeId: a.id, login: a.login, name: a.name, avatarUrl: a.avatarUrl })),
		labels,
		milestone: issue.milestone?.title ?? null,
		parentId: issue.parent?.id ?? null,
		subIssues: { total: issue.subIssuesSummary?.total ?? 0, completed: issue.subIssuesSummary?.completed ?? 0 },
		flagged: labels.some((l) => l.name.toLowerCase() === 'flagged'),
		state: issue.state,
		stateReason: issue.stateReason ?? null,
		position,
		updatedAt: issue.updatedAt,
		// List fields for the Reporter, Created, Resolution and Watching filters (`watching` is set by the caller).
		...(issue.author !== undefined ? { author: issue.author ? { login: issue.author.login, avatarUrl: issue.author.avatarUrl } : null } : {}),
		...(issue.createdAt ? { createdAt: issue.createdAt } : {}),
		...(issue.closedAt !== undefined ? { closedAt: issue.closedAt } : {}),
		...(custom ? { custom } : {}),
		...(cover ? { cover } : {})
	};
}

export function toRef(cfg: SpaceConfig, keyRepos: KeyRepo[], i: { id: string; number: number; title: string; state: 'OPEN' | 'CLOSED'; repository: { id: string; nameWithOwner: string }; issueType?: { name: string } | null }): ItemRef {
	return {
		id: i.id,
		key: itemKey(cfg.key, keyRepos, i.repository.id, i.number),
		number: i.number,
		repoName: i.repository.nameWithOwner,
		title: i.title,
		state: i.state,
		type: i.issueType?.name ?? null
	};
}

const ISSUE_Q = DOCS.Issue;

/** Re-read one issue and build its Item for this space. */
export async function fetchItem(s: SpaceCtx, iid: string): Promise<Item> {
	const d = await s.github.graphql<{ node: GhIssue | null }>(ISSUE_Q, { id: iid });
	if (!d.node?.id) throw notFound('Item not found');
	const pi = requireProjectItem(s, d.node);
	return toItem(s.config, s.keyRepos, d.node, pi);
}

/* ---------------- config writes ---------------- */

const UPDATE_README = DOCS.UpdateReadme;

/** Write a new config into the README (rev + 1). The caller has already checked the rev. */
export async function writeConfig(github: GitHub, project: { id: string; readme: string | null }, next: SpaceConfig): Promise<SpaceConfig> {
	// Old closed sprints lose their metadata first; a config still too big is refused clearly (REV-30).
	const bumped = bumpRev(pruneConfig(next));
	const readme = encodeConfig(project.readme, bumped);
	if (readme.length > MAX_README_CHARS)
		throw new HttpError(413, 'config_too_large', `The space settings are too large to save (${readme.length} of ${MAX_README_CHARS} characters); remove some quick filters, columns or workflow rules`);
	await github.graphql(UPDATE_README, { pid: project.id, readme });
	project.readme = readme;
	// What was written, as read back (schema key order, no undefined keys), so a read-back compare matches.
	return SpaceConfig.parse(bumped);
}

export function repoParts(fullName: string): { owner: string; name: string } {
	const [owner, name] = fullName.split('/');
	return { owner: owner!, name: name! };
}
