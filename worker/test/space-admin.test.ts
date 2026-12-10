import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { removeConfigBlock, encodeConfig } from '@boardapp/shared/config';
import { config, project, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

describe('removing a space from the app', () => {
	it('strips the config block, keeps human README text, and deletes our rows', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const p = { ...project(), readme: encodeConfig('Team notes stay here.', config()), repositories: { nodes: [{ ...project().repositories.nodes[0]!, viewerPermission: 'ADMIN' }] } };
		// The README on GitHub gained a line after the space was loaded: it must survive the removal.
		const now = encodeConfig('Team notes stay here.\n\nAdded on github.com a moment ago.', config());
		await env.DB.prepare('insert into automation_consent (space_id, user_id, login, consented_at) values (?1, ?2, ?3, ?4)').bind(sid, userId, 'alice', new Date().toISOString()).run();
		const gh = mockGitHub()
			.graphql('Space', { project: p, issues: [] })
			.graphql('ProjectReadme', { node: { id: p.id, readme: now } })
			.graphql('UpdateReadme', { updateProjectV2: { projectV2: { id: p.id } } });
		const res = await call(`/api/spaces/${sid}`, { method: 'DELETE', cookie });
		expect(res.status).toBe(204);
		expect(gh.gqlCalls('UpdateReadme')[0]!.variables.readme).toBe('Team notes stay here.\n\nAdded on github.com a moment ago.');
		expect(await env.DB.prepare('select 1 from automation_consent where space_id = ?1').bind(sid).first()).toBeNull();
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

describe('admin-only settings in a config patch', () => {
	const writerProject = () => ({ ...project(), repositories: { nodes: [{ ...project().repositories.nodes[0]!, viewerPermission: 'WRITE' }] } });

	it('a writer cannot change pull request automation or field kinds (they act as the consenting admin)', async () => {
		const { cookie, userId } = await signIn('wendy');
		const sid = await seedSpace(userId);
		const gh = mockGitHub().graphql('Space', { project: writerProject(), issues: [] }, { project: writerProject(), issues: [] }, { project: writerProject(), issues: [] });
		const auto = await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: 1, patch: { automation: { prOpened: null, prMerged: 'O_done' } } }) });
		expect(auto.status).toBe(403);
		const kinds = await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: 1, patch: { fieldKinds: { F_x: { k: 'url' } } } }) });
		expect(kinds.status).toBe(403);
		expect(gh.gqlCalls('UpdateReadme')).toHaveLength(0);
	});

	it('a writer may still save other settings, and resending the same automation values is not a change', async () => {
		const { cookie, userId } = await signIn('wendy2');
		const sid = await seedSpace(userId);
		const p = writerProject();
		const gh = mockGitHub()
			.graphql('Space', { project: p, issues: [] })
			.graphql('ProjectReadme', { node: { id: p.id, readme: p.readme } }, { node: { id: p.id, readme: encodeConfig('', { ...config(), rev: 2, name: 'Renamed' }) } })
			.graphql('UpdateReadme', { updateProjectV2: { projectV2: { id: p.id } } })
			.graphql('RenameProject', { updateProjectV2: { projectV2: { id: p.id } } });
		const res = await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: config().rev, patch: { name: 'Renamed', automation: config().automation } }) });
		expect(res.status, await res.clone().text()).toBe(200);
		expect(gh.gqlCalls('UpdateReadme')).toHaveLength(1);
	});
});
