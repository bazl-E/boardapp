// The board card's actions menu (rows 8, 10, 12, 171): the ... button on a card and its right-click menu.
// The board page supplies the actions (most come from #lib/item/quickActions, shared with the item view); this
// module decides which entries show, in which order, and which are disabled.
import type { BoardColumn, Item } from '@boardapp/shared';
import { isFlagged } from '@boardapp/shared';

export interface MenuEntry {
	label: string;
	onclick: () => void;
	danger?: boolean;
	disabled?: boolean;
	separator?: boolean;
}

export interface CardMenuActions {
	open(it: Item): void;
	edit(it: Item): void;
	copyLink(it: Item): void;
	copyKey(it: Item): void;
	toggleAssignMe(it: Item): void;
	rank(it: Item, where: 'top' | 'bottom'): void;
	moveTo(it: Item, col: BoardColumn): void;
	link(it: Item): void;
	parent(it: Item): void;
	labels(it: Item): void;
	cover(it: Item): void;
	flag(it: Item): void;
	removeFromSprint(it: Item): void;
	archive(it: Item): void;
	remove(it: Item): void;
}

export interface CardMenuEnv {
	canWrite: boolean;
	me?: string | null;
	/** The columns on the board (the Kanban backlog column is not one). */
	columns: BoardColumn[];
	/** Scrum board showing a sprint: the item can go back to the backlog. */
	inSprint: boolean;
	actions: CardMenuActions;
}

export function cardMenuItems(it: Item, env: CardMenuEnv): MenuEntry[] {
	const w = env.canWrite;
	const a = env.actions;
	const mine = !!env.me && it.assignees.some((x) => x.login === env.me);
	const ci = env.columns.findIndex((c) => !!it.statusId && c.statuses.includes(it.statusId));
	const out: MenuEntry[] = [
		{ label: 'Open', onclick: () => a.open(it) },
		{ label: 'Edit summary', disabled: !w, onclick: () => a.edit(it) },
		{ label: 'Copy link', onclick: () => a.copyLink(it) },
		{ label: 'Copy key', onclick: () => a.copyKey(it) },
		{ label: mine ? 'Unassign me' : 'Assign to me', disabled: !w || !env.me, separator: true, onclick: () => a.toggleAssignMe(it) },
		{ label: 'Top of column', disabled: !w, onclick: () => a.rank(it, 'top') },
		{ label: 'Bottom of column', disabled: !w, onclick: () => a.rank(it, 'bottom') },
		...env.columns
			.map((c, i) => ({ c, i }))
			.filter(({ c, i }) => i !== ci && c.statuses.length > 0)
			.map(({ c }) => ({ label: `Move to ${c.name}`, disabled: !w, onclick: () => a.moveTo(it, c) })),
		{ label: 'Link work item', disabled: !w, separator: true, onclick: () => a.link(it) },
		{ label: it.parentId ? 'Change parent' : 'Add parent', disabled: !w, onclick: () => a.parent(it) },
		{ label: 'Labels', disabled: !w, onclick: () => a.labels(it) }
	];
	// A picked cover shows whether or not the board's automatic covers are on, so Cover is always offered.
	out.push({ label: 'Cover', disabled: !w, onclick: () => a.cover(it) });
	out.push({ label: isFlagged(it) ? 'Remove flag' : 'Add flag', disabled: !w, onclick: () => a.flag(it) });
	if (env.inSprint && it.sprintId) out.push({ label: 'Remove from sprint', disabled: !w, onclick: () => a.removeFromSprint(it) });
	out.push(
		{ label: 'Archive', disabled: !w, separator: true, onclick: () => a.archive(it) },
		{ label: 'Delete', danger: true, disabled: !w, onclick: () => a.remove(it) }
	);
	return out;
}
