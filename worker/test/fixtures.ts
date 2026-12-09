import { env } from 'cloudflare:test';
import { defaultConfig, encodeConfig } from '@boardapp/shared/config';
import type { SpaceConfig } from '@boardapp/shared/domain';

export const PID = 'PVT_p1';
export const REPO = { id: 'R_1', name: 'web', nameWithOwner: 'acme/web', isPrivate: false, viewerPermission: 'ADMIN', owner: { login: 'acme' } };

export const STATUS_OPTS = [
	{ id: 'st_todo', name: 'To Do', color: 'GRAY', description: '' },
	{ id: 'st_prog', name: 'In Progress', color: 'BLUE', description: '' },
	{ id: 'st_done', name: 'Done', color: 'GREEN', description: '' }
];
export const PRIORITY_OPTS = [
	{ id: 'pr_high', name: 'High', color: 'ORANGE', description: '' },
	{ id: 'pr_low', name: 'Low', color: 'BLUE', description: '' }
];

export function fields(iterations: { id: string; title: string; startDate: string; duration: number }[] = [], completed: typeof iterations = []) {
	return {
		nodes: [
			{ __typename: 'ProjectV2SingleSelectField', id: 'F_status', name: 'Status', dataType: 'SINGLE_SELECT', options: STATUS_OPTS },
			{ __typename: 'ProjectV2SingleSelectField', id: 'F_prio', name: 'Priority', dataType: 'SINGLE_SELECT', options: PRIORITY_OPTS },
			{
				__typename: 'ProjectV2IterationField',
				id: 'F_sprint',
				name: 'Sprint',
				dataType: 'ITERATION',
				configuration: { duration: 14, startDay: 1, iterations, completedIterations: completed }
			},
			{ __typename: 'ProjectV2Field', id: 'F_points', name: 'Story points', dataType: 'NUMBER' },
			{ __typename: 'ProjectV2Field', id: 'F_due', name: 'Due date', dataType: 'DATE' }
		]
	};
}

export function config(patch: Partial<SpaceConfig> = {}): SpaceConfig {
	const cfg = defaultConfig({ key: 'APP', name: 'App', defaultRepo: REPO.id, type: 'scrum' });
	cfg.rev = 3;
	cfg.fields = { status: 'F_status', priority: 'F_prio', sprint: 'F_sprint', points: 'F_points', due: 'F_due' };
	cfg.statusMeta = { st_todo: { category: 'todo' }, st_prog: { category: 'inprogress' }, st_done: { category: 'done' } };
	cfg.boards[0]!.columns = STATUS_OPTS.map((o) => ({ name: o.name, statuses: [o.id], min: null, max: null }));
	return { ...cfg, ...patch };
}

export function project(opts: { config?: SpaceConfig; iterations?: Parameters<typeof fields>[0]; completed?: Parameters<typeof fields>[1] } = {}) {
	return {
		id: PID,
		number: 7,
		title: 'App',
		url: 'https://github.com/orgs/acme/projects/7',
		readme: encodeConfig('', opts.config ?? config()),
		viewerCanUpdate: true,
		owner: { __typename: 'Organization', id: 'O_1', login: 'acme' },
		fields: fields(opts.iterations, opts.completed),
		repositories: { nodes: [REPO] }
	};
}

export function issue(n: number, o: { state?: 'OPEN' | 'CLOSED'; statusId?: string | null; sprintId?: string | null; itemId?: string } = {}) {
	const values = valuesOf(o.itemId ?? `PVTI_${n}`, o.statusId ?? null, o.sprintId ?? null);
	return {
		id: `I_${n}`,
		number: n,
		title: `Issue ${n}`,
		state: o.state ?? 'OPEN',
		stateReason: null,
		updatedAt: '2026-12-09T00:00:00Z',
		repository: { id: REPO.id, name: REPO.name, nameWithOwner: REPO.nameWithOwner },
		issueType: { name: 'Task' },
		assignees: { nodes: [] },
		labels: { nodes: [] },
		milestone: null,
		parent: null,
		subIssuesSummary: { total: 0, completed: 0 },
		projectItems: { nodes: [{ project: { id: PID }, ...values }] }
	};
}

export function valuesOf(itemId: string, statusId: string | null, sprintId: string | null = null) {
	const nodes: unknown[] = [];
	if (statusId) nodes.push({ __typename: 'ProjectV2ItemFieldSingleSelectValue', optionId: statusId, field: { id: 'F_status' } });
	if (sprintId) nodes.push({ __typename: 'ProjectV2ItemFieldIterationValue', iterationId: sprintId, field: { id: 'F_sprint' } });
	return { id: itemId, isArchived: false, fieldValues: { nodes } };
}

/** Items page reply for the `Items` query. */
export function itemsPage(issues: ReturnType<typeof issue>[], next: string | null = null) {
	return {
		node: {
			items: {
				pageInfo: { hasNextPage: !!next, endCursor: next },
				nodes: issues.map((i) => ({ ...i.projectItems.nodes[0], content: { __typename: 'Issue', ...i } }))
			}
		}
	};
}

/** Insert a space row for PID with one repo. Returns the space id. */
export async function seedSpace(userId: string): Promise<string> {
	const sid = crypto.randomUUID();
	await env.DB.prepare(
		"insert into spaces (id, project_node_id, owner_login, owner_type, project_number, key, created_by) values (?1, ?2, 'acme', 'Organization', ?3, 'APP', ?4)"
	)
		.bind(sid, PID + '_' + sid, Math.floor(Math.random() * 1e6), userId)
		.run();
	// project_node_id must be unique per row; tests reply with PID for any id.
	await env.DB.prepare("insert into space_repos (space_id, repo_node_id, repo_full_name) values (?1, ?2, 'acme/web')").bind(sid, REPO.id).run();
	return sid;
}

/** `Items` reply for a Project of `pages` pages (cursor `p<k>`); `at(page)` returns the issues of a page. */
export function pagedItems(pages: number, at: (page: number) => ReturnType<typeof issue>[] = () => []) {
	return (c: { kind: string; variables?: Record<string, unknown> }) => {
		const after = (c.variables?.after as string | null | undefined) ?? null;
		const k = after ? Number(after.slice(1)) : 0;
		return itemsPage(at(k), k + 1 < pages ? `p${k + 1}` : null);
	};
}
