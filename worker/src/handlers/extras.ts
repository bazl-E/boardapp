import { DOCS } from '../gql-docs';
import type { Component, Version } from '@boardapp/shared/domain';
import { gh, itemsHint, mapLimit } from '../ctx';
import { forbidden, HttpError, invalid, notFound } from '../errors';
import { GitHubError, type GitHub } from '../github';
import { implement } from '../routes';
import { fetchItem, getSpaceRow, loadSpace, permissionOf, requireIssue, requireProjectItem, toRepo, type GhRepo, type RepoRow, type SpaceCtx } from '../space';
import { updateConfig } from './spaces';

const enc = encodeURIComponent;
const MAX_REPOS = 10;

/* ---------- versions (milestones with the same title in every linked repo) ---------- */

export interface RestMilestone {
	node_id: string;
	number: number;
	title: string;
	description: string | null;
	due_on: string | null;
	state: 'open' | 'closed';
}

async function milestones(github: GitHub, repos: RepoRow[]): Promise<{ repo: RepoRow; list: RestMilestone[] }[]> {
	return mapLimit(repos.slice(0, MAX_REPOS), 4, async (repo) => ({
		repo,
		list: await github.rest<RestMilestone[]>('GET', `/repos/${repo.repo_full_name}/milestones?state=all&per_page=100`)
	}));
}

export function group(all: { repo: RepoRow; list: RestMilestone[] }[]): Version[] {
	const by = new Map<string, Version>();
	for (const { repo, list } of all)
		for (const m of list) {
			let v = by.get(m.title);
			if (!v) {
				v = { title: m.title, description: m.description, dueOn: m.due_on ? m.due_on.slice(0, 10) : null, state: m.state, milestones: [] };
				by.set(m.title, v);
			}
			// Order-independent merge (repo order can tie on created_at): the earliest due date and the first
			// description win, whichever repo lists them.
			const due = m.due_on ? m.due_on.slice(0, 10) : null;
			if (due && (!v.dueOn || due < v.dueOn)) v.dueOn = due;
			if (!v.description && m.description) v.description = m.description;
			if (m.state === 'open') v.state = 'open'; // released only when closed everywhere
			v.milestones.push({ repoId: repo.repo_node_id, number: m.number, id: m.node_id });
		}
	return [...by.values()];
}

const dueOn = (d: string | null | undefined) => (d === undefined ? undefined : d === null ? null : `${d}T00:00:00Z`);

implement('GET /spaces/:sid/versions', async (c, { params, session }) => {
	const { repos } = await getSpaceRow(c, params.sid);
	return { versions: group(await milestones(gh(session), repos)) };
});

implement('POST /spaces/:sid/versions', async (c, { params, body, session }) => {
	const { repos } = await getSpaceRow(c, params.sid);
	const github = gh(session);
	for (const r of repos.slice(0, MAX_REPOS)) {
		try {
			await github.rest('POST', `/repos/${r.repo_full_name}/milestones`, { title: body.title, description: body.description, due_on: dueOn(body.dueOn) ?? undefined });
		} catch (e) {
			if (!(e instanceof GitHubError && e.status === 422)) throw e; // 422: already exists there
		}
	}
	const v = group(await milestones(github, repos)).find((x) => x.title === body.title);
	if (!v) throw notFound('Version not found after create');
	return v;
});

implement('PATCH /spaces/:sid/versions', async (c, { params, body, session }) => {
	const { repos } = await getSpaceRow(c, params.sid);
	const github = gh(session);
	const v = group(await milestones(github, repos)).find((x) => x.title === body.title);
	if (!v) throw notFound('Version not found');
	const byRepo = new Map(repos.map((r) => [r.repo_node_id, r.repo_full_name]));
	const patch = { title: body.newTitle, description: body.description, due_on: dueOn(body.dueOn), state: body.state };
	for (const m of v.milestones) await github.rest('PATCH', `/repos/${byRepo.get(m.repoId)}/milestones/${m.number}`, patch);
	const out = group(await milestones(github, repos)).find((x) => x.title === (body.newTitle ?? body.title));
	if (!out) throw notFound('Version not found after update');
	return out;
});

implement('DELETE /spaces/:sid/versions', async (c, { params, body, session }) => {
	const { repos } = await getSpaceRow(c, params.sid);
	const github = gh(session);
	const v = group(await milestones(github, repos)).find((x) => x.title === body.title);
	if (!v) throw notFound('Version not found');
	const byRepo = new Map(repos.map((r) => [r.repo_node_id, r.repo_full_name]));
	for (const m of v.milestones) await github.rest('DELETE', `/repos/${byRepo.get(m.repoId)}/milestones/${m.number}`);
	return null;
});

/* ---------- components (label component:<name> + config meta) ---------- */

const PREFIX = 'component:';

implement('GET /spaces/:sid/components', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const first = s.repos[0];
	const labels = first ? await s.github.rest<{ name: string; description: string | null }[]>('GET', `/repos/${first.repo_full_name}/labels?per_page=100`) : [];
	const names = new Set([...Object.keys(s.config.components), ...labels.filter((l) => l.name.startsWith(PREFIX)).map((l) => l.name.slice(PREFIX.length))]);
	const components: Component[] = [...names].sort().map((name) => ({ name, ...s.config.components[name] }));
	return { components };
});

async function eachRepo(repos: RepoRow[], fn: (r: RepoRow) => Promise<unknown>, ignore: number[]): Promise<void> {
	for (const r of repos.slice(0, MAX_REPOS)) {
		try {
			await fn(r);
		} catch (e) {
			if (!(e instanceof GitHubError && ignore.includes(e.status))) throw e;
		}
	}
}

implement('POST /spaces/:sid/components', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	await eachRepo(s.repos, (r) => s.github.rest('POST', `/repos/${r.repo_full_name}/labels`, { name: PREFIX + body.name, color: '8f7ee7', description: body.description ?? undefined }), [422]);
	await updateConfig(c, s, (cfg) => {
		cfg.components[body.name] = { lead: body.lead ?? null, defaultAssignee: body.defaultAssignee ?? null, description: body.description ?? null };
		return cfg;
	});
	return { name: body.name, ...s.config.components[body.name] };
});

implement('PATCH /spaces/:sid/components', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const name = body.newName ?? body.name;
	if (body.newName && body.newName !== body.name)
		await eachRepo(s.repos, (r) => s.github.rest('PATCH', `/repos/${r.repo_full_name}/labels/${enc(PREFIX + body.name)}`, { new_name: PREFIX + body.newName }), [404]);
	await updateConfig(c, s, (cfg) => {
		const cur = cfg.components[body.name] ?? {};
		delete cfg.components[body.name];
		cfg.components[name] = {
			lead: body.lead !== undefined ? body.lead : (cur.lead ?? null),
			defaultAssignee: body.defaultAssignee !== undefined ? body.defaultAssignee : (cur.defaultAssignee ?? null),
			description: body.description !== undefined ? body.description : (cur.description ?? null)
		};
		return cfg;
	});
	return { name, ...s.config.components[name] };
});

implement('DELETE /spaces/:sid/components', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	await eachRepo(s.repos, (r) => s.github.rest('DELETE', `/repos/${r.repo_full_name}/labels/${enc(PREFIX + body.name)}`), [404]);
	if (s.config.components[body.name])
		await updateConfig(c, s, (cfg) => {
			delete cfg.components[body.name];
			return cfg;
		});
	return null;
});

/* ---------- repos of a space ---------- */

implement('PUT /spaces/:sid/repos', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	if (permissionOf(s.project, session) !== 'admin') throw forbidden("Only space admins can change the space's repositories");
	const ids = [...new Set(body.repoIds)];
	const linked = new Set(s.project.repositories.nodes.map((r) => r.id));
	const want = new Set(ids);
	const d = await s.github.graphql<{ nodes: (GhRepo | null)[] }>(
		DOCS.ReposById,
		{ ids }
	);
	const repos = d.nodes.filter((r): r is GhRepo => !!r?.id);
	if (repos.length !== ids.length) throw notFound('Some repositories were not found');
	// GitHub links a Project only to repositories of the same owner; say so instead of GitHub's own error.
	const owner = s.project.owner.login.toLowerCase();
	const other = repos.filter((r) => r.owner.login.toLowerCase() !== owner);
	if (other.length) throw invalid(`Only repositories owned by ${s.project.owner.login} can be linked to this space (not ${other.map((r) => r.nameWithOwner).join(', ')})`);
	for (const r of repos)
		if (!linked.has(r.id))
			await s.github.graphql(DOCS.LinkRepo, {
				pid: s.project.id,
				rid: r.id
			});
	for (const id of linked)
		if (!want.has(id))
			await s.github.graphql(DOCS.UnlinkRepo, {
				pid: s.project.id,
				rid: id
			});
	const stmts = [c.env.DB.prepare('delete from space_repos where space_id = ?1 and repo_node_id not in (select value from json_each(?2))').bind(s.row.id, JSON.stringify(ids))];
	for (const r of repos) stmts.push(c.env.DB.prepare('insert or ignore into space_repos (space_id, repo_node_id, repo_full_name) values (?1, ?2, ?3)').bind(s.row.id, r.id, r.nameWithOwner));
	await c.env.DB.batch(stmts);
	if (!want.has(s.config.defaultRepo))
		await updateConfig(c, s, (cfg) => {
			cfg.defaultRepo = ids[0]!;
			return cfg;
		});
	return { repos: repos.map(toRepo) };
});

/* ---------- reactions, delete, transfer ---------- */

implement('POST /comments/:cid/reactions', async (_c, { params, body, session }) => {
	await gh(session).graphql(DOCS.React, {
		id: params.cid,
		content: body.content
	});
	return { ok: true as const };
});

implement('DELETE /comments/:cid/reactions', async (_c, { params, query, session }) => {
	await gh(session).graphql(DOCS.Unreact, { id: params.cid, content: query.content });
	return { ok: true as const };
});

implement('DELETE /items/:iid', async (c, { params, query, session }) => {
	// The issue must be an item of this space (REV-19): the hint then goes to the right room only.
	const s = await loadSpace(c, session, query.sid, [params.iid]);
	requireProjectItem(s, requireIssue(s, params.iid));
	await gh(session).graphql(DOCS.DeleteIssue, { id: params.iid });
	itemsHint(c, query.sid, session, [params.iid]);
	return null;
});

/**
 * The moved issue as an item of this space. GitHub keeps a transferred issue in user and organization Projects, but
 * attaches the item to the new issue a moment after the transfer (seen on real GitHub: the first read said "not in
 * the space" for a move that worked). Read again a few times, then add it to the Project as a last resort
 * (addProjectV2ItemById returns the existing item when there is one).
 */
async function movedItem(s: SpaceCtx, iid: string, waits = [400, 800, 1600]) {
	for (let i = 0; ; i++) {
		try {
			return await fetchItem(s, iid);
		} catch (e) {
			if (!(e instanceof HttpError && e.status === 404)) throw e;
			if (i >= waits.length) break;
			await new Promise((r) => setTimeout(r, waits[i]));
		}
	}
	await s.github.graphql(DOCS.AddToProject, { pid: s.project.id, cid: iid });
	return fetchItem(s, iid);
}

implement('POST /items/:iid/transfer', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	requireIssue(s, params.iid);
	if (!s.repos.some((r) => r.repo_node_id === body.repoId)) throw invalid('The target repository is not linked to the space');
	const d = await s.github.graphql<{ transferIssue: { issue: { id: string } } }>(
		DOCS.Transfer,
		{ id: params.iid, repo: body.repoId }
	);
	const newId = d.transferIssue.issue.id;
	const item = await movedItem(s, newId);
	itemsHint(c, s.row.id, session, [...new Set([params.iid, newId])]);
	return item;
});
