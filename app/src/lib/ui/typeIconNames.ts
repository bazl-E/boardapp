// Work type icons: names for the picker and which icon a type shows (pure, unit tested). The open space's
// choices live in typeIcons.svelte.ts.
import type { TypeIconId } from '@boardapp/shared';
import { TYPE_ICON_IDS } from '@boardapp/shared';

/** Names people see in the icon picker. */
export const TYPE_ICON_LABELS: Record<TypeIconId, string> = {
	epic: 'Hexagon',
	story: 'Bookmark',
	task: 'Check',
	bug: 'Diamond',
	subtask: 'Corner',
	bolt: 'Bolt',
	star: 'Star',
	flag: 'Flag',
	shield: 'Shield',
	wrench: 'Wrench',
	book: 'Book',
	beaker: 'Beaker',
	chat: 'Speech bubble',
	target: 'Target',
	heart: 'Heart',
	gem: 'Gem'
};

/** The built-in icon for a type name (the five standard types), else null. */
export function builtInIcon(type: string | null | undefined): TypeIconId | null {
	const t = (type ?? '').toLowerCase();
	if (t === 'sub-task') return 'subtask';
	return (['epic', 'story', 'task', 'bug', 'subtask'] as const).find((x) => x === t) ?? null;
}

/** The icon a type shows: the space's choice (case-insensitive name), else the built-in one, else null (a letter tile). */
export function iconFor(map: Record<string, TypeIconId>, type: string | null | undefined): TypeIconId | null {
	if (!type) return null;
	const want = type.toLowerCase();
	for (const [name, icon] of Object.entries(map)) if (name.toLowerCase() === want && (TYPE_ICON_IDS as readonly string[]).includes(icon)) return icon;
	return builtInIcon(type);
}
