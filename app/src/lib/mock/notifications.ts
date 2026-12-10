import type { Notification, NotificationKind, NotificationPrefs } from '@boardapp/shared';

/**
 * Mock inbox, prefs and push subscriptions, behind the same routes as the Worker.
 * The pretend teammate (riya-k) adds a notification when they move an item assigned to you.
 */

/** Fired on window when the mock adds a notification, so the bell refreshes at once. */
export const NOTIFY_EVENT = 'boardapp:notifications';

const FOLD_MS = 60_000;
/** Two rows added in the same millisecond still get different ids. */
let noteSeq = 0;
/** A made-up key in the right shape; the mock never sends a push. */
const MOCK_VAPID = 'BMockKeyForTheInMemoryServerOnly0000000000000000000000000000000000000000000000000000000';

export interface MockNotifyState {
	items: Notification[];
	prefs: NotificationPrefs;
	subs: { endpoint: string; p256dh: string; auth: string }[];
}

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

export function seedNotifications(spaceId: string, spaceKey: string): MockNotifyState {
	const n = (id: string, kind: NotificationKind, actor: string, num: number, summary: string, min: number, read = false, burst = 1): Notification => ({
		id,
		spaceId,
		spaceKey,
		issueId: `I_${num}`,
		issueKey: `${spaceKey}-${num}`,
		number: num,
		kind,
		actorLogin: actor,
		summary,
		burstCount: burst,
		readAt: read ? ago(min - 1) : null,
		createdAt: ago(min)
	});
	return {
		items: [
			n('N_4', 'mentioned', 'sam-ortiz', 7, `mentioned you in a comment on ${spaceKey}-7`, 4),
			n('N_3', 'assigned', 'riya-k', 4, `assigned you ${spaceKey}-4: Sign in with GitHub`, 35),
			n('N_2', 'status_changed', 'riya-k', 8, `moved ${spaceKey}-8 to In Review`, 90, false, 3),
			n('N_1', 'commented', 'sam-ortiz', 7, `commented on ${spaceKey}-7`, 60 * 26, true)
		],
		prefs: { pushEnabled: false, events: ['assigned', 'status_changed', 'commented', 'mentioned', 'sprint_started', 'labeled', 'renamed'], mutedSpaces: [], onlyMyItems: false, githubChanges: true },
		subs: []
	};
}

export class MockNotifications {
	constructor(public state: MockNotifyState) {}

	/** Add (or fold into a recent row) like the Worker does. */
	add(n: Omit<Notification, 'id' | 'burstCount' | 'readAt' | 'createdAt'>, o: { fromGithub?: boolean } = {}) {
		const p = this.state.prefs;
		if (!p.events.includes(n.kind) || (n.spaceId && p.mutedSpaces.includes(n.spaceId))) return;
		if (o.fromGithub && p.githubChanges === false) return;
		const now = Date.now();
		const recent = this.state.items.find((x) => x.issueId === n.issueId && x.kind === n.kind && now - Date.parse(x.createdAt) < FOLD_MS);
		if (recent) {
			Object.assign(recent, { summary: n.summary, actorLogin: n.actorLogin, burstCount: recent.burstCount + 1, readAt: null, createdAt: new Date(now).toISOString() });
			this.state.items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
		} else this.state.items.unshift({ ...n, id: `N_${now}_${++noteSeq}`, burstCount: 1, readAt: null, createdAt: new Date(now).toISOString() });
		if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(NOTIFY_EVENT));
	}

	routes(): Record<string, (i: { body: any; query: Record<string, string> }) => unknown> {
		// Read `this.state` on every call: restore() swaps the object after a reload.
		const self = this;
		return {
			'GET /notifications': () => ({ items: structuredClone(self.state.items.slice(0, 50)), cursor: null, unread: self.state.items.filter((x) => !x.readAt).length }),
			'POST /notifications/read': ({ body }) => {
				const now = new Date().toISOString();
				for (const x of self.state.items) if (!x.readAt && (body.all || body.ids?.includes(x.id))) x.readAt = now;
				return { ok: true };
			},
			'GET /me/notification-prefs': () => structuredClone(self.state.prefs),
			'PUT /me/notification-prefs': ({ body }) => {
				self.state.prefs = { ...structuredClone(body), githubChanges: body.githubChanges ?? self.state.prefs.githubChanges ?? true };
				return structuredClone(self.state.prefs);
			},
			'GET /push/vapid-key': () => ({ publicKey: MOCK_VAPID }),
			'POST /push/subscriptions': ({ body }) => {
				self.state.subs = self.state.subs.filter((x) => x.endpoint !== body.endpoint);
				self.state.subs.push({ endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth });
				return { ok: true };
			},
			'DELETE /push/subscriptions': ({ body }) => {
				self.state.subs = self.state.subs.filter((x) => x.endpoint !== body.endpoint);
				return { ok: true };
			}
		};
	}
}
