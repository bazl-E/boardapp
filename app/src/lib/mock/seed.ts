import type { Comment, Item, Label, Priority, Repo, Space, SpaceConfig, Sprint, StatusOption, User } from '@boardapp/shared';

/** Seed data for the in-memory mock API. One space "APP" on one repo, three people, 25 items. */

export const ME: User & { id: string } = { id: 'u1', nodeId: 'U_alex', login: 'alex-dev', name: 'Alex Moreno', avatarUrl: null };
export const USERS: User[] = [
	ME,
	{ nodeId: 'U_riya', login: 'riya-k', name: 'Riya Kapoor', avatarUrl: null },
	{ nodeId: 'U_sam', login: 'sam-ortiz', name: 'Sam Ortiz', avatarUrl: null }
];

export const REPOS: Repo[] = [
	{ id: 'R_app', owner: 'acme', name: 'app', fullName: 'acme/app', private: false, viewerPermission: 'ADMIN', hasIssueTypes: true },
	{ id: 'R_web', owner: 'acme', name: 'web', fullName: 'acme/web', private: true, viewerPermission: 'WRITE', hasIssueTypes: true },
	{ id: 'R_docs', owner: 'acme', name: 'docs', fullName: 'acme/docs', private: false, viewerPermission: 'READ', hasIssueTypes: false },
	{ id: 'R_notes', owner: 'alex-dev', name: 'notes', fullName: 'alex-dev/notes', private: true, viewerPermission: 'ADMIN', hasIssueTypes: false }
];

export const STATUSES: StatusOption[] = [
	{ id: 'st_todo', name: 'To Do', color: 'GRAY', category: 'todo' },
	{ id: 'st_prog', name: 'In Progress', color: 'BLUE', category: 'inprogress' },
	{ id: 'st_review', name: 'In Review', color: 'PURPLE', category: 'inprogress' },
	{ id: 'st_test', name: 'Ready for Testing', color: 'YELLOW', category: 'inprogress' },
	{ id: 'st_done', name: 'Done', color: 'GREEN', category: 'done' }
];

export const PRIORITIES: Priority[] = [
	{ id: 'pr_highest', name: 'Highest', color: 'RED' },
	{ id: 'pr_high', name: 'High', color: 'ORANGE' },
	{ id: 'pr_medium', name: 'Medium', color: 'YELLOW' },
	{ id: 'pr_low', name: 'Low', color: 'BLUE' },
	{ id: 'pr_lowest', name: 'Lowest', color: 'GRAY' }
];

export const LABELS: Label[] = [
	{ name: 'frontend', color: '1d76db' },
	{ name: 'backend', color: '0e8a16' },
	{ name: 'ux', color: 'd876e3' },
	{ name: 'performance', color: 'fbca04' },
	{ name: 'flagged', color: 'b60205' },
	{ name: 'component:auth', color: 'c5def5' },
	{ name: 'component:billing', color: 'c5def5' }
];

export const SPRINTS: Sprint[] = [
	{ id: 'it_0', title: 'APP Sprint 0', startDate: '2026-11-17', duration: 14, state: 'closed', goal: 'Ship the skeleton', completedAt: '2026-11-30T17:00:00Z' },
	{ id: 'it_1', title: 'APP Sprint 1', startDate: '2026-12-01', duration: 14, state: 'active', goal: 'Sign-in and the first board', completedAt: null },
	{ id: 'it_2', title: 'APP Sprint 2', startDate: '2026-12-15', duration: 14, state: 'future', goal: null, completedAt: null }
];

export const SPACE: Space = {
	id: 'sp_app',
	projectId: 'PVT_app',
	ownerLogin: 'acme',
	ownerType: 'Organization',
	projectNumber: 7,
	key: 'APP',
	name: 'App platform',
	syncMode: 'webhook',
	url: 'https://github.com/orgs/acme/projects/7'
};

export function seedConfig(): SpaceConfig {
	return {
		v: 1,
		rev: 3,
		key: 'APP',
		name: 'App platform',
		defaultRepo: 'R_app',
		fields: { status: 'F_status', priority: 'F_priority', sprint: 'F_sprint', points: 'F_points', due: 'F_due' },
		statusMeta: Object.fromEntries(STATUSES.map((s) => [s.id, { category: s.category }])),
		workflow: { mode: 'free', transitions: [], global: [] },
		workTypes: { mode: 'native', levels: { Epic: 1, Story: 0, Task: 0, Bug: 0, Subtask: -1 } },
		boards: [
			{
				id: 'b1',
				name: 'APP board',
				type: 'scrum',
				filter: '',
				columns: [
					{ name: 'To Do', statuses: ['st_todo'], min: null, max: null },
					{ name: 'In Progress', statuses: ['st_prog', 'st_review'], min: 1, max: 4 },
					{ name: 'Ready for Testing', statuses: ['st_test'], min: null, max: 2 },
					{ name: 'Done', statuses: ['st_done'], min: null, max: null }
				],
				swimlanes: { by: 'none', queries: [{ name: 'Urgent', query: 'priority in (Highest, High)' }, { name: 'Bugs', query: 'type = Bug' }] },
				customFilters: [
					{ id: 'cf1', name: 'Bugs', query: 'type = Bug', description: 'Only bugs' },
					{ id: 'cf2', name: 'High priority', query: 'priority in (Highest, High)' }
				],
				card: { fields: [], colorBy: 'none' },
				estimation: 'points',
				kanbanBacklog: false
			}
		],
		sprints: Object.fromEntries(SPRINTS.map((s) => [s.id, { state: s.state, goal: s.goal ?? null, completedAt: s.completedAt ?? null }])),
		components: { auth: { lead: 'riya-k' }, billing: { lead: 'sam-ortiz' } },
		sharedFilters: [],
		automation: { prOpened: null, prMerged: null }
	};
}

type Seed = [type: string, title: string, status: string, priority: string | null, sprint: string | null, points: number | null, assignees: string[], labels: string[], parent: number | null];

const L = (n: string) => LABELS.find((l) => l.name === n)!;
const U = (l: string) => USERS.find((u) => u.login === l)!;

const SEEDS: Seed[] = [
	['Epic', 'Sign-in and accounts', 'st_prog', 'pr_high', null, null, ['alex-dev'], [], null], // 1
	['Epic', 'Board and backlog', 'st_todo', 'pr_medium', null, null, ['riya-k'], [], null], // 2
	['Epic', 'Billing', 'st_todo', 'pr_low', null, null, [], ['component:billing'], null], // 3
	['Story', 'Sign in with GitHub', 'st_done', 'pr_highest', 'it_1', 5, ['alex-dev'], ['backend', 'component:auth'], 1], // 4
	['Story', 'Show the spaces list after sign-in', 'st_review', 'pr_high', 'it_1', 3, ['riya-k'], ['frontend'], 1], // 5
	['Task', 'Store sessions in an encrypted cookie', 'st_prog', 'pr_high', 'it_1', 2, ['alex-dev'], ['backend', 'component:auth'], 1], // 6
	['Bug', 'Redirect loop after the token expires', 'st_todo', 'pr_highest', 'it_1', 3, ['sam-ortiz'], ['backend', 'flagged'], 1], // 7
	['Story', 'Drag cards between board columns', 'st_prog', 'pr_high', 'it_1', 8, ['riya-k', 'alex-dev'], ['frontend', 'ux'], 2], // 8
	['Story', 'Rank items in the backlog', 'st_todo', 'pr_medium', 'it_1', 5, ['riya-k'], ['frontend'], 2], // 9
	['Task', 'Column WIP limits in the header', 'st_test', 'pr_medium', 'it_1', 2, ['sam-ortiz'], ['frontend'], 2], // 10
	['Bug', 'Card titles overflow on narrow columns', 'st_test', 'pr_low', 'it_1', 1, ['riya-k'], ['frontend', 'ux'], 2], // 11
	['Task', 'Quick filters on the board', 'st_todo', 'pr_medium', 'it_1', 3, [], ['frontend'], 2], // 12
	['Subtask', 'Assignee avatar row', 'st_done', 'pr_medium', 'it_1', 1, ['riya-k'], [], 12], // 13
	['Subtask', 'Filter menu by type and label', 'st_todo', 'pr_medium', 'it_1', 1, [], [], 12], // 14
	['Subtask', 'Keep filters in the URL', 'st_prog', 'pr_low', 'it_1', 1, ['alex-dev'], [], 12], // 15
	['Story', 'Start and complete sprints', 'st_todo', 'pr_medium', 'it_2', 5, [], [], 2], // 16
	['Story', 'Bulk edit from the backlog', 'st_todo', 'pr_low', 'it_2', 3, ['sam-ortiz'], [], 2], // 17
	['Task', 'Invoice email template', 'st_todo', 'pr_low', 'it_2', 2, [], ['component:billing'], 3], // 18
	['Bug', 'Slow board load with 500 items', 'st_todo', 'pr_high', null, 5, [], ['performance', 'frontend'], 2], // 19
	['Story', 'Live updates when a teammate moves a card', 'st_todo', 'pr_medium', null, 8, [], ['backend'], 2], // 20
	['Task', 'Pick a payment provider', 'st_todo', 'pr_lowest', null, null, [], ['component:billing'], 3], // 21
	['Task', 'Write the onboarding guide', 'st_todo', null, null, 1, ['sam-ortiz'], [], null], // 22
	['Bug', 'Avatar images missing in dark mode', 'st_todo', 'pr_low', null, 1, [], ['ux'], null], // 23
	['Story', 'Notification bell with unread count', 'st_todo', 'pr_medium', null, 5, [], ['frontend'], null], // 24
	['Task', 'Clean up old sessions every night', 'st_done', 'pr_low', 'it_0', 2, ['alex-dev'], ['backend'], 1] // 25
];

export interface MockItem extends Item {
	body: string;
	createdAt: string;
	author: User | null;
	blockedBy: string[];
	related: string[];
	timeline: { at: string; actor: User | null; from: string | null; to: string | null }[];
	watching: boolean;
}

export function seedItems(now = Date.now()): MockItem[] {
	const items: MockItem[] = SEEDS.map(([type, title, status, priority, sprint, points, assignees, labels, parent], i) => {
		const n = i + 1;
		const updated = new Date(now - (i % 5 === 0 ? 2 : 30 + i * 6) * 3600_000).toISOString();
		const created = new Date(now - (20 - (i % 7)) * 86400_000).toISOString();
		return {
			id: `I_${n}`,
			projectItemId: `PVTI_${n}`,
			repo: 'R_app',
			repoName: 'acme/app',
			number: n,
			key: `APP-${n}`,
			title,
			type,
			statusId: status,
			priorityId: priority,
			sprintId: sprint,
			points,
			dueDate: n === 7 ? '2026-12-07' : n === 10 ? '2026-12-11' : n === 16 ? '2026-12-22' : null,
			assignees: assignees.map(U),
			labels: labels.map(L),
			milestone: n <= 15 ? 'v0.1' : null,
			parentId: parent ? `I_${parent}` : null,
			subIssues: { total: 0, completed: 0 },
			flagged: labels.includes('flagged'),
			state: status === 'st_done' ? 'CLOSED' : 'OPEN',
			stateReason: status === 'st_done' ? 'COMPLETED' : null,
			position: n * 1000,
			updatedAt: updated,
			body: n === 7 ? 'When the GitHub token expires the app sends people to **sign in** again, and that page sends them back.\n\n- Steps: sign in, wait an hour, reload.\n- Expected: one sign-in, then the board.' : n % 3 === 0 ? '' : `Notes for **${title.toLowerCase()}**.`,
			createdAt: created,
			author: U(['alex-dev', 'riya-k', 'sam-ortiz'][i % 3]!),
			blockedBy: n === 9 ? ['I_8'] : n === 20 ? ['I_6'] : [],
			related: [],
			timeline:
				status === 'st_todo'
					? []
					: [{ at: new Date(now - 3 * 86400_000).toISOString(), actor: U('alex-dev'), from: 'st_todo', to: status }],
			watching: n % 2 === 0
		};
	});
	return items;
}

export function seedComments(now = Date.now()): Record<string, Comment[]> {
	const c = (id: string, login: string, body: string, hoursAgo: number, mine: boolean): Comment => ({
		id,
		author: U(login),
		body,
		bodyHTML: '',
		createdAt: new Date(now - hoursAgo * 3600_000).toISOString(),
		updatedAt: new Date(now - hoursAgo * 3600_000).toISOString(),
		viewerCanUpdate: mine,
		viewerCanDelete: mine
	});
	return {
		I_7: [c('C_1', 'sam-ortiz', 'I can reproduce this on the staging build.', 20, false), c('C_2', 'alex-dev', 'Looking at the cookie expiry now, @riya-k can you check the redirect?', 5, true)],
		I_8: [c('C_3', 'riya-k', 'Keyboard moves work too, testing in Safari next.', 3, false)]
	};
}
