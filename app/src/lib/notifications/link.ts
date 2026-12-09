import type { Notification } from '@boardapp/shared';

export const notificationsKey = ['notifications'] as const;

/** Where a notification leads: the item page, or the board for sprint events. Null when the space is unknown. */
export function notificationLink(n: Pick<Notification, 'kind' | 'issueKey' | 'spaceKey' | 'number'>): string | null {
	const key = n.spaceKey ?? /^([A-Za-z][A-Za-z0-9]{1,9})-/.exec(n.issueKey)?.[1]?.toUpperCase() ?? null;
	if (!key) return null;
	if (n.kind === 'sprint_started' || n.kind === 'sprint_completed') return `/s/${key}/board`;
	const num = n.number ?? Number(/(\d+)$/.exec(n.issueKey)?.[1] ?? NaN);
	return Number.isFinite(num) && num > 0 ? `/s/${key}/item/${num}` : `/s/${key}/board`;
}
