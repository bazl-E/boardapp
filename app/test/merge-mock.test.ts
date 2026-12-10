import { describe, expect, it } from 'vitest';
import { createApiClient } from '@boardapp/shared';
import { createMockFetch } from '../src/lib/mock/fetch';
import { MockServer } from '../src/lib/mock/mockServer';
import { installItemMock } from '../src/lib/item/mock';
import { runMergeSteps } from '../src/lib/backlog/merge';

const sid = 'sp_app';
function setup() {
	const server = new MockServer();
	installItemMock(server);
	const api = createApiClient(createMockFetch(server, { latency: 0 }), { validate: true });
	const s = server.st(sid);
	const by = (k: string) => s.items.find((x) => x.key === k)!;
	return { server, api, s, by };
}

describe('bulk merge mock route', () => {
	it('plans, then merges step by step like the Worker (responses match the contract)', async () => {
		const { api, s, by } = setup();
		by('APP-23').parentId = by('APP-22').id;
		by('APP-22').blockedBy = [by('APP-24').id];
		const body = { keepId: by('APP-20').id, mergeIds: [by('APP-19').id, by('APP-22').id] };
		const dry = await api('POST /spaces/:sid/merge', { params: { sid }, body: { ...body, dryRun: true } });
		expect(dry.steps).toBe(4);
		expect(dry.plan.labels).toEqual(['performance', 'frontend']);
		expect(dry.plan.items[1]!.children.map((r) => r.key)).toEqual(['APP-23']);
		expect(by('APP-19').state).toBe('OPEN');

		const res = await runMergeSteps((step) => api('POST /spaces/:sid/merge', { params: { sid }, body: { ...body, step } }));
		expect(res.failed).toEqual([]);
		expect(res.item?.key).toBe('APP-20');
		expect(by('APP-20').body).toContain('### Merged from APP-22: Write the onboarding guide');
		expect(by('APP-20').assignees.map((a) => a.login)).toContain('sam-ortiz');
		expect(by('APP-20').blockedBy).toContain(by('APP-24').id);
		expect(by('APP-23').parentId).toBe(by('APP-20').id);
		for (const k of ['APP-19', 'APP-22']) expect([by(k).state, by(k).stateReason]).toEqual(['CLOSED', 'DUPLICATE']);
		expect(s.comments[by('APP-20').id]!.at(-1)!.body).toMatch(/^Merged 2 items into this one:/);
		expect(s.comments[by('APP-19').id]!.at(-1)!.body).toMatch(/^Closed as a duplicate of APP-20 /);
	});

	it('refuses read access and a merge of an item into itself', async () => {
		const { api, s, by } = setup();
		await expect(api('POST /spaces/:sid/merge', { params: { sid }, body: { keepId: by('APP-1').id, mergeIds: [by('APP-1').id] } })).rejects.toMatchObject({ status: 400 });
		s.permission = 'read';
		await expect(api('POST /spaces/:sid/merge', { params: { sid }, body: { keepId: by('APP-1').id, mergeIds: [by('APP-2').id] } })).rejects.toMatchObject({ status: 403 });
	});
});
