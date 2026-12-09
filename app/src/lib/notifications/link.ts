import type { Notification } from '@boardapp/shared';
import { itemRouteSegment, parseKey } from '@boardapp/shared';

export const notificationsKey = ['notifications'] as const;

/** Where a notification leads: the item page, or the board for sprint events. Null when the space is unknown. */
export function notificationLink(n: Pick<Notification, 'kind' | 'issueKey' | 'spaceKey' | 'number' | 'route'>): string | null {
	const key = n.spaceKey ?? /^([A-Za-z][A-Za-z0-9]{1,9})-/.exec(n.issueKey)?.[1]?.toUpperCase() ?? null;
	if (!key) return null;
	if (n.kind === 'sprint_started' || n.kind === 'sprint_completed') return `/s/${key}/board`;
	// The server's route segment (`7` or `api-7`) when it sends one.
	if (n.route && /^(?:[A-Za-z0-9._-]+-)?\d+$/.test(n.route)) return `/s/${key}/item/${encodeURIComponent(n.route)}`;
	// Older rows: keep the repo segment of multi-repo keys (`APP-web-12` -> `web-12`), or the link opens the same number in another repo (REV-17).
	const parsed = parseKey(n.issueKey);
	const num = n.number ?? parsed?.number ?? NaN;
	if (!Number.isFinite(num) || num <= 0) return `/s/${key}/board`;
	const repo = parsed && parsed.number === num ? parsed.repoName : null;
	return `/s/${key}/item/${itemRouteSegment(repo, num, !!repo)}`;
}
