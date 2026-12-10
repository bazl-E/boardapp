// Card covers in the space settings (handlers/items-cover.ts): PUT /items/:iid/cover for writers, the config write
// with its read-back retry, the cap, and dropping entries of items that left the space.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeConfig, encodeConfig } from '@boardapp/shared/config';
import { MAX_COVERS } from '@boardapp/shared/cover';
import type { SpaceConfig } from '@boardapp/shared/domain';
import { config, issue, PID, project, REPO, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn, type GqlCall } from './helpers';

afterEach(() => vi.unstubAllGlobals());

type Proj = ReturnType<typeof project>;

/** GitHub with one Project whose README the writes change; `others` answers the CoverItems check. */
function github(p: Proj, opts: { issues?: unknown[]; inSpace?: (id: string) => boolean | 'deleted'; onWrite?: (readme: string, n: number) => void } = {}) {
	let writes = 0;
	return mockGitHub()
		.graphql('Space', () => ({ project: structuredClone(p), issues: opts.issues ?? [issue(1)] }))
		.graphql('CoverItems', (c) => ({
			nodes: ((c as GqlCall).variables.ids as string[]).map((id) => {
				const v = opts.inSpace ? opts.inSpace(id) : true;
				if (v === 'deleted') return null;
				return { id, projectItems: { nodes: [{ project: { id: v ? PID : 'PVT_other' } }] } };
			})
		}))
		.graphql('ProjectReadme', () => ({ node: { id: PID, readme: p.readme } }))
		.graphql('UpdateReadme', (c) => {
			p.readme = (c as GqlCall).variables.readme as string;
			opts.onWrite?.(p.readme, ++writes);
			return { updateProjectV2: { projectV2: { id: PID } } };
		});
}

async function setup(login: string) {
	const { cookie, userId } = await signIn(login);
	const sid = await seedSpace(userId);
	return { cookie, sid };
}
const put = (cookie: string, sid: string, iid: string, cover: unknown) => call(`/api/items/${iid}/cover`, { method: 'PUT', cookie, body: json({ sid, cover }) });
const writer = (cfg?: SpaceConfig): Proj => {
	const p = project({ config: cfg });
	// Not an admin: write access to the repo only.
	p.repositories = { nodes: [{ ...REPO, viewerPermission: 'WRITE' }] } as never;
	return p;
};

describe('PUT /items/:iid/cover', () => {
	it('a writer sets, changes and clears a cover; the README keeps one short entry', async () => {
		const { cookie, sid } = await setup('cov1');
		const p = writer();
		github(p);
		const res = await put(cookie, sid, 'I_1', { kind: 'color', color: 'dusk' });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ rev: 4, covers: { I_1: 'dusk' } });
		expect(decodeConfig(p.readme).covers).toEqual({ I_1: 'dusk' });

		github(p);
		await put(cookie, sid, 'I_1', { kind: 'image', id: 'a1b2-shot.png' });
		expect(decodeConfig(p.readme).covers).toEqual({ I_1: 'i:a1b2-shot.png' });
		github(p);
		await put(cookie, sid, 'I_1', null);
		expect(decodeConfig(p.readme).covers).toEqual({});
	});

	it('readers are refused and nothing is written; an item outside the space is a 404', async () => {
		const { cookie, sid } = await setup('cov2');
		const p = project();
		p.viewerCanUpdate = false;
		const gh = github(p);
		const res = await put(cookie, sid, 'I_1', { kind: 'none' });
		expect(res.status).toBe(403);
		expect(gh.ops()).not.toContain('UpdateReadme');

		const q = writer();
		const other = issue(2);
		other.projectItems = { nodes: [{ ...other.projectItems.nodes[0]!, project: { id: 'PVT_other' } }] };
		const gh2 = github(q, { issues: [other] });
		expect((await put(cookie, sid, 'I_2', { kind: 'none' })).status).toBe(404);
		expect(gh2.ops()).not.toContain('UpdateReadme');
	});

	it('refuses a bad image name before anything is read', async () => {
		const { cookie, sid } = await setup('cov3');
		const gh = github(writer());
		const res = await put(cookie, sid, 'I_1', { kind: 'image', id: '../x y' });
		expect(res.status).toBe(400);
		expect(gh.ops()).toEqual([]);
	});

	it('two people at once: when the read-back shows another write with the same rev, the cover is applied again on top', async () => {
		const { cookie, sid } = await setup('cov4');
		const p = writer();
		github(p, {
			onWrite: (readme, n) => {
				if (n !== 1) return;
				// Someone else's cover landed with the same rev between our write and the read-back.
				const theirs = decodeConfig(readme);
				p.readme = encodeConfig(p.readme, { ...theirs, covers: { I_9: 'red' } });
			}
		});
		const res = await put(cookie, sid, 'I_1', { kind: 'color', color: 'teal' });
		expect(res.status).toBe(200);
		const cfg = decodeConfig(p.readme);
		expect(cfg.covers).toEqual({ I_9: 'red', I_1: 'teal' });
		expect(cfg.rev).toBe(5);
	});

	it('drops entries of deleted items and items moved to another Project, checking 100 ids per read', async () => {
		const { cookie, sid } = await setup('cov5');
		const covers: Record<string, string> = { I_keep: 'blue', I_deleted: 'red', I_moved: 'teal' };
		for (let i = 0; i < 150; i++) covers[`I_x${i}`] = '-';
		const p = writer(config({ covers }));
		const gh = github(p, { inSpace: (id) => (id === 'I_deleted' ? 'deleted' : id !== 'I_moved') });
		expect((await put(cookie, sid, 'I_1', { kind: 'none' })).status).toBe(200);
		const out = decodeConfig(p.readme).covers!;
		expect(out.I_keep).toBe('blue');
		expect(out.I_1).toBe('-');
		expect('I_deleted' in out).toBe(false);
		expect('I_moved' in out).toBe(false);
		expect(Object.keys(out)).toHaveLength(152);
		expect(gh.gqlCalls('CoverItems').map((c) => (c.variables.ids as string[]).length)).toEqual([100, 53]);
	});

	it('a full map refuses a new cover with a clear message; changing an existing one still works', async () => {
		const { cookie, sid } = await setup('cov6');
		const covers = Object.fromEntries(Array.from({ length: MAX_COVERS }, (_, i) => [`I_c${i}`, 'blue']));
		const p = writer(config({ covers }));
		const gh = github(p);
		const res = await put(cookie, sid, 'I_1', { kind: 'color', color: 'red' });
		expect(res.status).toBe(409);
		const err = (await res.json()) as { error: { code: string; message: string } };
		expect(err.error.code).toBe('covers_full');
		expect(err.error.message).toMatch(/300 picked covers/);
		expect(gh.ops()).not.toContain('UpdateReadme');

		github(p, { issues: [{ ...issue(1), id: 'I_c5' }] });
		expect((await put(cookie, sid, 'I_c5', { kind: 'color', color: 'red' })).status).toBe(200);
		expect(decodeConfig(p.readme).covers!.I_c5).toBe('red');
	});

	it('the admin settings patch cannot change covers', async () => {
		const { cookie, sid } = await setup('cov7');
		const p = project({ config: config({ covers: { I_1: 'blue' } }) });
		github(p);
		const res = await call(`/api/spaces/${sid}/config`, { method: 'PATCH', cookie, body: json({ rev: 3, patch: { name: 'X', covers: {} } }) });
		expect(res.status).toBe(200);
		expect(decodeConfig(p.readme).covers).toEqual({ I_1: 'blue' });
	});
});
