import { componentsOf, compileQuery, formatQueryError, type CompletionContext, type Item, type QueryError, type SpaceDetail } from '@boardapp/shared';

/** Autocomplete values for the query input, from the loaded spaces and items. */
export function completionContext(spaces: SpaceDetail[], items: Item[] = [], people: string[] = []): CompletionContext {
	const uniq = (a: (string | null | undefined)[]) => [...new Set(a.filter((x): x is string => !!x))].sort((x, y) => x.localeCompare(y));
	return {
		statuses: uniq(spaces.flatMap((s) => s.statuses.map((o) => o.name))),
		priorities: uniq(spaces.flatMap((s) => s.priorities.map((o) => o.name))),
		sprints: uniq(spaces.flatMap((s) => s.sprints.map((o) => o.title))),
		types: uniq(['Epic', 'Story', 'Task', 'Bug', 'Subtask', ...items.map((i) => i.type)]),
		labels: uniq(items.flatMap((i) => i.labels.map((l) => l.name)).filter((n) => !n.startsWith('component:'))),
		components: uniq(items.flatMap((i) => componentsOf(i))),
		versions: uniq(items.map((i) => i.milestone)),
		people: uniq([...people, ...items.flatMap((i) => i.assignees.map((a) => a.login))]),
		epics: items.filter((i) => i.type === 'Epic').map((i) => ({ key: i.key, title: i.title })),
		spaces: uniq(spaces.map((s) => s.key))
	};
}

/** The parse or value error of a query against a space, with a two-line caret display, or null when it is fine. */
export function queryProblem(query: string, space?: SpaceDetail | SpaceDetail[], me?: string): { error: QueryError; pretty: string } | null {
	if (!query.trim()) return null;
	const r = compileQuery(query, { space, me });
	return r.ok ? null : { error: r.error, pretty: formatQueryError(query, r.error) };
}
