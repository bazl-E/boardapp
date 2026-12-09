import { describe, expect, it } from 'vitest';
import { createApiClient } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { USERS } from '../src/lib/mock/seed';
import { notificationLink } from '../src/lib/notifications/link';

function setup() {
	const server = new MockServer();
	const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
	return { server, api };
}

describe('mock notifications', () => {
	it('inbox, mark one read, mark all read', async () => {
		const { api } = setup();
		const a = await api('GET /notifications');
		expect(a.items.length).toBeGreaterThan(2);
		expect(a.unread).toBe(3);
		await api('POST /notifications/read', { body: { ids: [a.items[0]!.id] } });
		expect((await api('GET /notifications')).unread).toBe(2);
		await api('POST /notifications/read', { body: { all: true } });
		expect((await api('GET /notifications')).unread).toBe(0);
	});

	it('a teammate moving my item adds one notification and folds repeats', async () => {
		const { api, server } = setup();
		const st = [...server.spaces.values()][0]!;
		const mine = st.items.find((x) => x.assignees.some((u) => u.login === 'alex-dev') && x.state === 'OPEN')!;
		const before = (await api('GET /notifications')).items.length;
		const riya = USERS.find((u) => u.login === 'riya-k')!;
		server.setStatus(st, mine, st.statuses[1]!.id === mine.statusId ? st.statuses[2]!.id : st.statuses[1]!.id, riya);
		server.setStatus(st, mine, st.statuses[3]!.id, riya);
		const after = await api('GET /notifications');
		expect(after.items.length).toBe(before + 1);
		expect(after.items[0]).toMatchObject({ kind: 'status_changed', actorLogin: 'riya-k', burstCount: 2, issueKey: mine.key, readAt: null });
	});

	it('prefs round-trip and turn events off', async () => {
		const { api, server } = setup();
		const p = await api('GET /me/notification-prefs');
		await api('PUT /me/notification-prefs', { body: { ...p, events: [] } });
		const st = [...server.spaces.values()][0]!;
		const mine = st.items.find((x) => x.assignees.some((u) => u.login === 'alex-dev'))!;
		const n = (await api('GET /notifications')).items.length;
		server.setStatus(st, mine, st.statuses[0]!.id === mine.statusId ? st.statuses[1]!.id : st.statuses[0]!.id, USERS.find((u) => u.login === 'riya-k')!);
		expect((await api('GET /notifications')).items.length).toBe(n);
	});

	it('push subscribe and unsubscribe, vapid key', async () => {
		const { api, server } = setup();
		expect((await api('GET /push/vapid-key')).publicKey).toBeTruthy();
		await api('POST /push/subscriptions', { body: { endpoint: 'https://push.example/x', keys: { p256dh: 'a', auth: 'b' } } });
		expect(server.notes.state.subs).toHaveLength(1);
		await api('DELETE /push/subscriptions', { body: { endpoint: 'https://push.example/x' } });
		expect(server.notes.state.subs).toHaveLength(0);
	});
});

describe('notification links', () => {
	it('item page, board for sprints, key fallback', () => {
		expect(notificationLink({ kind: 'commented', issueKey: 'APP-7', spaceKey: 'APP', number: 7 })).toBe('/s/APP/item/7');
		expect(notificationLink({ kind: 'commented', issueKey: 'APP-web-12' })).toBe('/s/APP/item/web-12');
		// REV-17: multi-repo keys keep the repo, also when the server sends the number.
		expect(notificationLink({ kind: 'commented', issueKey: 'APP-api-7', spaceKey: 'APP', number: 7 })).toBe('/s/APP/item/api-7');
		expect(notificationLink({ kind: 'assigned', issueKey: 'APP-my-repo-3', spaceKey: 'APP', number: 3 })).toBe('/s/APP/item/my-repo-3');
		// The server's `route` wins; anything that is not a route segment is ignored.
		expect(notificationLink({ kind: 'commented', issueKey: 'APP-api-7', spaceKey: 'APP', number: 7, route: 'api-7' })).toBe('/s/APP/item/api-7');
		expect(notificationLink({ kind: 'commented', issueKey: 'APP-7', spaceKey: 'APP', number: 7, route: '../x' })).toBe('/s/APP/item/7');
		expect(notificationLink({ kind: 'sprint_started', issueKey: 'Sprint 4', spaceKey: 'APP' })).toBe('/s/APP/board');
		expect(notificationLink({ kind: 'sprint_started', issueKey: 'Sprint 4' })).toBeNull();
	});
});
