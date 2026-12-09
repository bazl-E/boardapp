/**
 * Assignee for a new item created without one: the lead (or else the default assignee) of the first of its
 * `component:<name>` labels whose component has one. Null when nothing applies.
 */
export function componentAssignee(
	components: Record<string, { lead?: string | null; defaultAssignee?: string | null }> | undefined,
	labels: string[] | undefined
): string | null {
	if (!components || !labels) return null;
	const byLower = new Map(Object.entries(components).map(([k, v]) => [k.toLowerCase(), v]));
	for (const l of labels) {
		if (!l.toLowerCase().startsWith('component:')) continue;
		const c = byLower.get(l.slice('component:'.length).toLowerCase());
		const who = c?.lead || c?.defaultAssignee;
		if (who) return who;
	}
	return null;
}
