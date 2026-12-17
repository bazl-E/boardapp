/** Fields, operators and functions of the query language. */

export type QueryFieldName =
	| 'space'
	| 'type'
	| 'status'
	| 'statusCategory'
	| 'assignee'
	| 'reporter'
	| 'priority'
	| 'labels'
	| 'component'
	| 'sprint'
	| 'fixVersion'
	| 'parent'
	| 'text'
	| 'summary'
	| 'created'
	| 'updated'
	| 'resolved'
	| 'due'
	| 'lastViewed'
	| 'description'
	| 'comment'
	| 'resolution'
	| 'flagged'
	| 'watcher'
	| 'storyPoints'
	| 'key'
	| 'number'
	| 'rank'
	| 'linked'
	| 'parentEpic'
	| 'votes'
	| 'linkType'
	| 'hierarchyLevel';

/** Link types `linkType` matches: GitHub's blocking links plus the app's clones, causes and duplicates links. */
export const LINK_TYPES = ['blocks', 'is blocked by', 'clones', 'is cloned by', 'causes', 'is caused by', 'duplicates', 'is duplicated by', 'parent', 'child'] as const;

/** text: `~` only. eq: equality and lists. user: eq plus user functions. date/number: comparisons. */
export type FieldKind = 'text' | 'eq' | 'user' | 'sprint' | 'date' | 'number' | 'bool' | 'order';

export interface FieldDef {
	name: QueryFieldName;
	aliases: string[];
	kind: FieldKind;
	description: string;
	/** Can be used in ORDER BY. */
	orderable: boolean;
	/** WAS and CHANGED are allowed (GitHub keeps history only for these). */
	history?: boolean;
}

export const FIELDS: FieldDef[] = [
	{ name: 'space', aliases: ['project'], kind: 'eq', description: 'Space key', orderable: true },
	{ name: 'type', aliases: ['issuetype', 'worktype'], kind: 'eq', description: 'Work type', orderable: true },
	{ name: 'status', aliases: [], kind: 'eq', description: 'Status', orderable: true, history: true },
	{ name: 'statusCategory', aliases: ['category'], kind: 'eq', description: 'To Do, In Progress or Done', orderable: true },
	{ name: 'assignee', aliases: [], kind: 'user', description: 'Assigned person', orderable: true, history: true },
	{ name: 'reporter', aliases: ['author', 'creator'], kind: 'user', description: 'Who created it', orderable: true },
	{ name: 'priority', aliases: [], kind: 'eq', description: 'Priority', orderable: true },
	{ name: 'labels', aliases: ['label'], kind: 'eq', description: 'Labels', orderable: false, history: true },
	{ name: 'component', aliases: ['components'], kind: 'eq', description: 'Component', orderable: true },
	{ name: 'sprint', aliases: ['iteration'], kind: 'sprint', description: 'Sprint', orderable: true },
	{ name: 'fixVersion', aliases: ['version', 'milestone', 'release'], kind: 'eq', description: 'Release', orderable: true },
	{ name: 'parent', aliases: ['epic', 'epiclink'], kind: 'eq', description: 'Parent item (key or id)', orderable: true },
	{ name: 'text', aliases: [], kind: 'text', description: 'Title, key and description', orderable: false },
	{ name: 'summary', aliases: ['title'], kind: 'text', description: 'Title only', orderable: true },
	{ name: 'created', aliases: ['createddate'], kind: 'date', description: 'Created date', orderable: true },
	{ name: 'updated', aliases: ['updateddate'], kind: 'date', description: 'Last updated', orderable: true },
	{ name: 'resolved', aliases: ['resolveddate', 'closed', 'closeddate'], kind: 'date', description: 'Date it was closed', orderable: true },
	{ name: 'description', aliases: ['body'], kind: 'text', description: 'Description only (search)', orderable: false },
	{ name: 'comment', aliases: ['comments'], kind: 'text', description: 'Comment text (search)', orderable: false },
	{ name: 'due', aliases: ['duedate'], kind: 'date', description: 'Due date', orderable: true },
	{ name: 'lastViewed', aliases: ['lastvieweddate'], kind: 'date', description: 'When you last opened it', orderable: true },
	{ name: 'resolution', aliases: [], kind: 'eq', description: "Done, Won't do or Duplicate", orderable: true },
	{ name: 'flagged', aliases: ['flag'], kind: 'bool', description: 'true or false', orderable: true },
	{ name: 'watcher', aliases: ['watchers'], kind: 'user', description: 'Watching person', orderable: false },
	{ name: 'storyPoints', aliases: ['points', 'storypoint', 'estimate'], kind: 'number', description: 'Story points', orderable: true },
	{ name: 'key', aliases: ['issuekey', 'issue', 'id'], kind: 'eq', description: 'Item key like APP-12', orderable: true },
	{ name: 'number', aliases: ['issuenumber'], kind: 'number', description: 'Issue number', orderable: true },
	{ name: 'rank', aliases: [], kind: 'order', description: 'Board order (ORDER BY only)', orderable: true },
	{ name: 'linked', aliases: ['issuelink', 'links'], kind: 'eq', description: 'Linked item (blocks or is blocked by), key', orderable: false },
	{ name: 'parentEpic', aliases: ['parentepic'], kind: 'eq', description: 'Epic above the item (any level), key or title', orderable: false },
	{ name: 'votes', aliases: ['vote'], kind: 'number', description: 'Votes (+1 reactions)', orderable: true },
	{ name: 'linkType', aliases: ['issuelinktype', 'linktypes'], kind: 'eq', description: 'How it links to other items: blocks, is blocked by, clones, causes…', orderable: false },
	{ name: 'hierarchyLevel', aliases: ['level'], kind: 'number', description: 'Work type level: 1 epic, 0 standard, -1 subtask', orderable: true }
];

const norm = (s: string) => s.toLowerCase().replace(/[\s_-]/g, '');
const BY_KEY = new Map<string, FieldDef>();
for (const f of FIELDS) {
	BY_KEY.set(norm(f.name), f);
	for (const a of f.aliases) BY_KEY.set(norm(a), f);
}

export function findField(name: string): FieldDef | undefined {
	return BY_KEY.get(norm(name));
}

export function fieldDef(name: QueryFieldName): FieldDef {
	return BY_KEY.get(norm(name))!;
}

export type CmpOp = '=' | '!=' | '~' | '!~' | '>' | '>=' | '<' | '<=';

export function opsFor(kind: FieldKind): string[] {
	switch (kind) {
		case 'text':
			return ['~', '!~'];
		case 'eq':
		case 'user':
		case 'sprint':
			return ['=', '!=', 'IN', 'NOT IN', 'IS'];
		case 'date':
		case 'number':
			return ['=', '!=', '>', '>=', '<', '<=', 'IN', 'NOT IN', 'IS'];
		case 'bool':
			return ['=', '!='];
		case 'order':
			return [];
	}
}

export interface FunctionDef {
	name: string;
	kinds: FieldKind[];
	/** Max number of arguments. */
	args: number;
	description: string;
	/** Only these fields take the function (for functions of a broad kind such as eq). */
	fields?: QueryFieldName[];
}

export const FUNCTIONS: FunctionDef[] = [
	{ name: 'currentUser', kinds: ['user'], args: 0, description: 'You' },
	{ name: 'membersOf', kinds: ['user'], args: 1, description: 'Members of a team' },
	{ name: 'openSprints', kinds: ['sprint'], args: 0, description: 'Active sprints' },
	{ name: 'futureSprints', kinds: ['sprint'], args: 0, description: 'Sprints not started' },
	{ name: 'closedSprints', kinds: ['sprint'], args: 0, description: 'Completed sprints' },
	{ name: 'now', kinds: ['date'], args: 0, description: 'This moment' },
	{ name: 'startOfDay', kinds: ['date'], args: 1, description: 'Today at 00:00 (offset like -1d)' },
	{ name: 'endOfDay', kinds: ['date'], args: 1, description: 'Today at 23:59' },
	{ name: 'startOfWeek', kinds: ['date'], args: 1, description: 'Monday of this week (offset like -1w)' },
	{ name: 'endOfWeek', kinds: ['date'], args: 1, description: 'Sunday of this week' },
	{ name: 'startOfMonth', kinds: ['date'], args: 1, description: 'First day of this month (offset like -1)' },
	{ name: 'endOfMonth', kinds: ['date'], args: 1, description: 'Last day of this month (offset like -1)' },
	{ name: 'startOfYear', kinds: ['date'], args: 1, description: 'January 1 of this year (offset like -1)' },
	{ name: 'endOfYear', kinds: ['date'], args: 1, description: 'December 31 of this year (offset like -1)' },
	{ name: 'releasedVersions', kinds: ['eq'], fields: ['fixVersion'], args: 1, description: 'Released versions (closed milestones), optionally of one space' },
	{ name: 'unreleasedVersions', kinds: ['eq'], fields: ['fixVersion'], args: 1, description: 'Versions not released yet (open milestones)' },
	{ name: 'latestReleasedVersion', kinds: ['eq'], fields: ['fixVersion'], args: 1, description: 'The released version with the latest date' },
	{ name: 'earliestUnreleasedVersion', kinds: ['eq'], fields: ['fixVersion'], args: 1, description: 'The next version to release (earliest date)' },
	{ name: 'standardWorkTypes', kinds: ['eq'], fields: ['type'], args: 0, description: 'Work types that are not subtasks' },
	{ name: 'subtaskWorkTypes', kinds: ['eq'], fields: ['type'], args: 0, description: 'Subtask work types' },
	{ name: 'componentsLeadByUser', kinds: ['eq'], fields: ['component'], args: 1, description: 'Components led by you (or by the login given)' },
	{ name: 'updatedBy', kinds: ['eq'], fields: ['key'], args: 3, description: 'Items a person created or changed, optionally between two dates' },
	{ name: 'watchedWorkItems', kinds: ['eq'], fields: ['key'], args: 0, description: 'Items you watch' },
	{ name: 'linkedWorkItems', kinds: ['eq'], fields: ['key'], args: 1, description: 'Items linked to the given item' },
	{ name: 'parentEpic', kinds: ['eq'], fields: ['key'], args: 1, description: 'Items under the given epic' },
	{ name: 'workItemHistory', kinds: ['eq'], fields: ['key'], args: 0, description: 'Items you opened' }
];

/** Whether `fn` can be used as a value of field `f` (kind `kind`). */
export function functionFits(fn: FunctionDef, f: QueryFieldName, kind: FieldKind): boolean {
	return fn.kinds.includes(kind) && (!fn.fields || fn.fields.includes(f));
}

export function findFunction(name: string): FunctionDef | undefined {
	const n = name.toLowerCase();
	return FUNCTIONS.find((f) => f.name.toLowerCase() === n);
}

export const KEYWORDS = new Set(['and', 'or', 'not', 'in', 'is', 'empty', 'null', 'order', 'by', 'asc', 'desc', 'was', 'changed']);
