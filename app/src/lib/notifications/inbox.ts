// Inbox filters for the bell menu: All, Direct (things done to you) and Watching (activity on items you follow),
// plus "Only unread". Pure functions so they are unit tested without the menu.
import type { Notification, NotificationKind } from '@boardapp/shared';

export type InboxTab = 'all' | 'direct' | 'watching';

export const INBOX_TABS: { id: InboxTab; label: string }[] = [
	{ id: 'all', label: 'All' },
	{ id: 'direct', label: 'Direct' },
	{ id: 'watching', label: 'Watching' }
];

/** Kinds addressed to you: someone assigned or unassigned you, or mentioned you. */
export const DIRECT_KINDS: ReadonlySet<NotificationKind> = new Set<NotificationKind>(['assigned', 'unassigned', 'mentioned']);

export function isDirect(n: Pick<Notification, 'kind'>): boolean {
	return DIRECT_KINDS.has(n.kind);
}

export function filterInbox<T extends Pick<Notification, 'kind' | 'readAt'>>(items: T[], tab: InboxTab, onlyUnread: boolean): T[] {
	return items.filter((n) => {
		if (onlyUnread && n.readAt) return false;
		if (tab === 'direct') return isDirect(n);
		if (tab === 'watching') return !isDirect(n);
		return true;
	});
}

/** Unread count per tab, for the small badges next to the tab names. */
export function unreadByTab(items: Pick<Notification, 'kind' | 'readAt'>[]): Record<InboxTab, number> {
	const out: Record<InboxTab, number> = { all: 0, direct: 0, watching: 0 };
	for (const n of items) {
		if (n.readAt) continue;
		out.all++;
		out[isDirect(n) ? 'direct' : 'watching']++;
	}
	return out;
}

/** Empty state wording for a tab. */
export function emptyInboxText(tab: InboxTab, onlyUnread: boolean): string {
	if (onlyUnread) return tab === 'all' ? 'Nothing unread. Nice work.' : `Nothing unread in ${tab === 'direct' ? 'Direct' : 'Watching'}.`;
	if (tab === 'direct') return 'No one has assigned or mentioned you yet.';
	if (tab === 'watching') return 'No news on the items you watch.';
	return 'You are all caught up.';
}

const STORE = 'boardapp:inbox-view';

/** The last tab and toggle, remembered per browser. */
export function loadInboxView(): { tab: InboxTab; onlyUnread: boolean } {
	try {
		const v = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { tab?: string; onlyUnread?: boolean } | null;
		const tab = INBOX_TABS.some((t) => t.id === v?.tab) ? (v!.tab as InboxTab) : 'all';
		return { tab, onlyUnread: v?.onlyUnread === true };
	} catch {
		return { tab: 'all', onlyUnread: false };
	}
}

export function saveInboxView(v: { tab: InboxTab; onlyUnread: boolean }): void {
	try {
		localStorage.setItem(STORE, JSON.stringify(v));
	} catch {
		/* private mode: not remembered */
	}
}
