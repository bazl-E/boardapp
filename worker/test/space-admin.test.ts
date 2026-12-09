import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { removeConfigBlock, encodeConfig } from '@boardapp/shared/config';
import { config, project, seedSpace } from './fixtures';
import { call, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

describe('removing a space from the app', () => {
	it('strips the config block, keeps human README text, and deletes our rows', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const p = { ...project(), readme: encodeConfig('Team notes stay here.', config()), repositories: { nodes: [{ ...project().repositories.nodes[0]!, viewerPermission: 'ADMIN' }] } };
		const gh = mockGitHub().graphql('Space', { project: p, issues: [] }).graphql('UpdateReadme', { updateProjectV2: { projectV2: { id: p.id } } });
		const res = await call(`/api/spaces/${sid}`, { method: 'DELETE', cookie });
		expect(res.status).toBe(204);
		expect(gh.gqlCalls('UpdateReadme')[0]!.variables.readme).toBe('Team notes stay here.');
		const row = await env.DB.prepare('select id from spaces where id = ?1').bind(sid).first();
		expect(row).toBeNull();
		const repos = await env.DB.prepare('select count(*) as n from space_repos where space_id = ?1').bind(sid).first<{ n: number }>();
		expect(repos!.n).toBe(0);
	});

	it('refuses non-admins', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const p = { ...project(), repositories: { nodes: [{ ...project().repositories.nodes[0]!, viewerPermission: 'WRITE' }] } };
		mockGitHub().graphql('Space', { project: p, issues: [] });
		const res = await call(`/api/spaces/${sid}`, { method: 'DELETE', cookie });
		expect(res.status).toBe(403);
	});

	it('removeConfigBlock drops the default note too', () => {
		expect(removeConfigBlock(encodeConfig('', config()))).toBe('');
	});
});
