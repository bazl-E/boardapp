// Built-in filters (row 127): ready-made searches on the Filters and Search pages. They are queries in our query
// language, so they run like any saved filter and can be saved as a copy.
import { keysQuery } from '../foryou/recent';

export interface DefaultFilter {
	id: string;
	name: string;
	query: string;
}

export const DEFAULT_FILTERS: DefaultFilter[] = [
	{ id: 'my-open', name: 'My open work', query: 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC' },
	{ id: 'reported', name: 'Reported by me', query: 'reporter = currentUser() ORDER BY created DESC' },
	{ id: 'all', name: 'All work', query: 'ORDER BY created DESC' },
	{ id: 'open', name: 'Open work', query: 'statusCategory != Done ORDER BY updated DESC' },
	{ id: 'done', name: 'Done work', query: 'statusCategory = Done ORDER BY updated DESC' },
	{ id: 'viewed', name: 'Viewed recently', query: '' },
	{ id: 'created', name: 'Created recently', query: 'created >= -1w ORDER BY created DESC' },
	{ id: 'resolved', name: 'Resolved recently', query: 'resolved >= -1w ORDER BY resolved DESC' },
	{ id: 'updated', name: 'Updated recently', query: 'updated >= -1w ORDER BY updated DESC' }
];

/** The default filters with "Viewed recently" filled from this browser's recent items (left out when there are none). */
export function defaultFilters(recentKeys: string[]): DefaultFilter[] {
	const viewed = keysQuery(recentKeys);
	return DEFAULT_FILTERS.flatMap((f) => (f.id !== 'viewed' ? [f] : viewed ? [{ ...f, query: viewed }] : []));
}

export const defaultFilterHref = (f: DefaultFilter) => `/search?mode=query&q=${encodeURIComponent(f.query)}`;
