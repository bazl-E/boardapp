import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/index';
import { seedSpace } from './fixtures';
import { call, json, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const dash = (id: string, name = 'Team') => ({ id, name, widgets: [{ id: 'w1', kind: 'two-d', w: 2, x: 'assignee', y: 'status' }] });

describe('private dashboards (D1)', () => {
	it('save, list, update, delete; never another person', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		const fetchSpy = vi.fn(() => Promise.reject(new Error('no GitHub call expected')));
		vi.stubGlobal('fetch', fetchSpy);

		const put = await call(`/api/spaces/${sid}/dashboards/d1`, { method: 'PUT', cookie, body: json(dash('d1')) });
		expect(put.status).toBe(200);
		expect(await put.json()).toMatchObject({ id: 'd1', name: 'Team' });
		await call(`/api/spaces/${sid}/dashboards/d1`, { method: 'PUT', cookie, body: json(dash('d1', 'Renamed')) });
		await call(`/api/spaces/${sid}/dashboards/d2`, { method: 'PUT', cookie, body: json(dash('d2', 'Second')) });
		const list = (await (await call(`/api/spaces/${sid}/dashboards`, { cookie })).json()) as { dashboards: { id: string; name: string }[] };
		expect(list.dashboards.map((d) => d.name)).toEqual(['Renamed', 'Second']);

		const other = await signIn('mallory');
		const theirs = (await (await call(`/api/spaces/${sid}/dashboards`, { cookie: other.cookie })).json()) as { dashboards: unknown[] };
		expect(theirs.dashboards).toEqual([]);
		// Deleting someone else's id does nothing.
		await call(`/api/spaces/${sid}/dashboards/d1`, { method: 'DELETE', cookie: other.cookie });

		expect((await call(`/api/spaces/${sid}/dashboards/d1`, { method: 'DELETE', cookie })).status).toBe(204);
		const after = (await (await call(`/api/spaces/${sid}/dashboards`, { cookie })).json()) as { dashboards: { id: string }[] };
		expect(after.dashboards.map((d) => d.id)).toEqual(['d2']);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('refuses a body that does not match the path, a bad widget, or an unknown space', async () => {
		const { cookie, userId } = await signIn();
		const sid = await seedSpace(userId);
		expect((await call(`/api/spaces/${sid}/dashboards/d1`, { method: 'PUT', cookie, body: json(dash('other')) })).status).toBe(400);
		const bad = { ...dash('d1'), widgets: [{ id: 'w', kind: 'pie', w: 9 }] };
		expect((await call(`/api/spaces/${sid}/dashboards/d1`, { method: 'PUT', cookie, body: json(bad) })).status).toBe(400);
		expect((await call(`/api/spaces/nope/dashboards/d1`, { method: 'PUT', cookie, body: json(dash('d1')) })).status).toBe(404);
	});
});
