import { beforeEach, describe, expect, it } from 'vitest';
import { createApiClient } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { installPlatformMock } from '../src/lib/mock/platform';
import { hourLabel } from '../src/lib/notifications/email';

/** PLATFORM round 4 mock routes behave like the Worker's (validated against the shared contract). */
function setup() {
	const server = new MockServer();
	installPlatformMock(server);
	const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
	return { server: server as MockServer & { platformSendDue: () => number }, api };
}

beforeEach(() => {
	try {
		sessionStorage.clear();
	} catch {
		/* node: no storage, the mock keeps state in memory */
	}
});

describe('email mock', () => {
	it('a new address waits for the link in the dev mail; the link confirms it', async () => {
		const { api } = setup();
		const base = { enabled: true, events: ['assigned' as const], digest: false, digestHour: 8, timeZone: 'UTC' };
		const s = await api('PUT /me/email', { body: { ...base, address: 'a@example.com' } });
		expect(s).toMatchObject({ available: true, provider: 'log', verified: false, address: 'a@example.com' });
		const { messages } = await api('GET /dev/mail');
		const link = /\/email\/confirm\?token=(\S+)/.exec(messages[0]!.text!)![1]!;
		await expect(api('POST /email/confirm', { body: { token: 'mock.other%40x.co' } })).rejects.toMatchObject({ status: 400 });
		expect(await api('POST /email/confirm', { body: { token: link } })).toEqual({ ok: true, address: 'a@example.com' });
		expect((await api('GET /me/email')).verified).toBe(true);
	});

	it('filter subscriptions: board views refused; a run mails the matches with a link that removes only that subscription', async () => {
		const { api, server } = setup();
		await api('PUT /me/email', { body: { address: 'a@example.com', enabled: true, events: [], digest: false, digestHour: 8, timeZone: 'UTC' } });
		await api('POST /email/confirm', { body: { token: 'mock.a%40example.com' } });
		await expect(api('POST /me/filter-subscriptions', { body: { filterId: 'F_seed2', frequency: 'daily', hour: 8, timeZone: 'UTC' } })).rejects.toMatchObject({ status: 400 });
		const sub = await api('POST /me/filter-subscriptions', { body: { filterId: 'F_seed1', frequency: 'weekly', weekday: 1, hour: 8, timeZone: 'UTC' } });
		expect(sub).toMatchObject({ filterName: 'My open bugs', frequency: 'weekly', weekday: 1 });
		expect(server.platformSendDue()).toBe(1);
		const mail = (await api('GET /dev/mail')).messages.find((m) => m.kind === 'filter')!;
		expect(mail.subject).toMatch(/^My open bugs: \d+ work items?$/);
		const token = /unsubscribe\?token=(\S+)/.exec(mail.text!)![1]!;
		expect(await api('POST /email/unsubscribe', { body: { token } })).toEqual({ ok: true, scope: `sub:${sub.id}` });
		expect((await api('GET /me/filter-subscriptions')).subscriptions).toEqual([]);
	});

	it('hour labels', () => {
		expect(hourLabel(0)).toBe('00:00');
		expect(hourLabel(17)).toBe('17:00');
	});
});
