// Item History (GET /items/:iid): the issue timeline events other than status changes, mapped to HistoryEvent.
// Project field changes other than status (priority, points, sprint) are not in the issue timeline at all.
import type { ItemHistoryEvent, HistoryKind } from '@boardapp/shared';

type Actor = { login: string; avatarUrl: string | null } | null | undefined;
export interface HistoryNode {
	__typename: string;
	createdAt?: string;
	actor?: Actor;
	assignee?: { login?: string } | null;
	label?: { name: string } | null;
	previousTitle?: string;
	currentTitle?: string;
	milestoneTitle?: string;
	stateReason?: string | null;
	parent?: { id: string } | null;
}

const KIND: Record<string, HistoryKind> = {
	AssignedEvent: 'assigned',
	UnassignedEvent: 'unassigned',
	LabeledEvent: 'labeled',
	UnlabeledEvent: 'unlabeled',
	RenamedTitleEvent: 'renamed',
	MilestonedEvent: 'milestoned',
	DemilestonedEvent: 'demilestoned',
	ClosedEvent: 'closed',
	ReopenedEvent: 'reopened',
	ParentIssueAddedEvent: 'parentAdded',
	ParentIssueRemovedEvent: 'parentRemoved'
};

/**
 * Timeline nodes to History entries, oldest first. `parentKey` turns the parent issue into its item key
 * (an issue outside the space keeps its node id). Unknown or incomplete nodes are skipped.
 */
export function historyEvents(nodes: (HistoryNode | null)[] | undefined, parentKey: (p: { id: string }) => string): ItemHistoryEvent[] {
	const out: ItemHistoryEvent[] = [];
	for (const n of nodes ?? []) {
		const kind = n && KIND[n.__typename];
		if (!n || !kind || !n.createdAt) continue;
		const actor = n.actor ? { login: n.actor.login, avatarUrl: n.actor.avatarUrl ?? null } : null;
		let from: string | null = null;
		let to: string | null = null;
		switch (kind) {
			case 'assigned':
				to = n.assignee?.login ?? null;
				break;
			case 'unassigned':
				from = n.assignee?.login ?? null;
				break;
			case 'labeled':
				to = n.label?.name ?? null;
				break;
			case 'unlabeled':
				from = n.label?.name ?? null;
				break;
			case 'renamed':
				from = n.previousTitle ?? null;
				to = n.currentTitle ?? null;
				break;
			case 'milestoned':
				to = n.milestoneTitle ?? null;
				break;
			case 'demilestoned':
				from = n.milestoneTitle ?? null;
				break;
			case 'closed':
				to = n.stateReason ?? 'COMPLETED';
				break;
			case 'parentAdded':
				to = n.parent ? parentKey(n.parent) : null;
				break;
			case 'parentRemoved':
				from = n.parent ? parentKey(n.parent) : null;
				break;
		}
		// An assignee, label or parent that is gone (deleted account, label or issue) leaves nothing to show.
		if (from === null && to === null && kind !== 'reopened') continue;
		out.push({ kind, at: n.createdAt, actor, from, to });
	}
	return out.sort((a, b) => a.at.localeCompare(b.at));
}
