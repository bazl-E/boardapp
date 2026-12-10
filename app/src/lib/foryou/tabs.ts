// For you page tabs (?tab=): Worked on, Viewed, Assigned to me, Starred, Watching.

export const FOR_YOU_TABS = [
	{ id: 'worked', label: 'Worked on' },
	{ id: 'viewed', label: 'Viewed' },
	{ id: 'assigned', label: 'Assigned to me' },
	{ id: 'starred', label: 'Starred' },
	{ id: 'watching', label: 'Watching' }
] as const;
export type ForYouTab = (typeof FOR_YOU_TABS)[number]['id'];

/** The tab named by ?tab=, else Worked on. */
export function forYouTab(param: string | null): ForYouTab {
	return FOR_YOU_TABS.some((t) => t.id === param) ? (param as ForYouTab) : 'worked';
}

/**
 * Worked on: items you are assigned to or created that changed in the last 30 days, newest change first.
 * (GitHub keeps no per-person activity log we can read cheaply, so assignee and reporter stand in for "involves".)
 */
export const WORKED_ON_Q = '(assignee = currentUser() OR reporter = currentUser()) AND updated >= -30d ORDER BY updated DESC';
export const ASSIGNED_Q = 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';
export const WATCHING_Q = 'watcher = currentUser() ORDER BY updated DESC';
