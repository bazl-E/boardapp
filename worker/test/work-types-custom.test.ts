import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, project, REPO, seedSpace } from './fixtures';
import { call, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

describe('custom label work types', () => {
	it('names in config.workTypes.levels become label types with their level, and get their label', async () => {
		const { cookie, userId } = await signIn('bob');
		const sid = await seedSpace(userId);
		const cfg = config({ workTypes: { mode: 'label', levels: { Spike: 0, Initiative: 2 } } });
		const p = { ...project({ config: cfg }), owner: { __typename: 'User', id: 'U_o', login: 'owner1' }, repositories: { nodes: [{ ...REPO, viewerPermission: 'WRITE' }] } };
		const gh = mockGitHub()
			.graphql('Space', { project: p, issues: [] })
			.on('GET', /^\/repos\/acme\/web\/labels/, [{ name: 'type:epic' }, { name: 'type:story' }, { name: 'type:task' }, { name: 'type:bug' }, { name: 'type:subtask' }])
			.on('POST', '/repos/acme/web/labels', {});
		const res = await call(`/api/spaces/${sid}/work-types`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { mode: string; workTypes: { name: string; level: number; source: string; id: string }[] };
		expect(d.mode).toBe('label');
		expect(d.workTypes.find((t) => t.name === 'Spike')).toMatchObject({ level: 0, source: 'label', id: 'label:type:spike' });
		expect(d.workTypes.find((t) => t.name === 'Initiative')).toMatchObject({ level: 2 });
		const posts = gh.calls.filter((c) => c.kind === 'rest' && c.method === 'POST').map((c) => (c as { body: { name: string; color: string } }).body);
		expect(posts).toEqual([
			{ name: 'type:spike', color: 'ededed', description: 'Work type: Spike' },
			{ name: 'type:initiative', color: 'ededed', description: 'Work type: Initiative' }
		]);
	});
});
