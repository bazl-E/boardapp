// Card covers (shared/cover.ts): PUT /items/:iid/cover sets one entry of the space settings' `covers` map. Anyone
// who may edit items may pick a cover, so this is not the admin-only config patch. It goes through the normal
// config write (fresh README read, read back, applied once more on a clash), so two people picking covers at the
// same time both keep theirs. Entries of items that left the space are dropped on the way (one batched read).
import { CoverMapFull, setCoverEntry } from '@boardapp/shared/cover';
import { forbidden, HttpError, notFound } from '../errors';
import { DOCS } from '../gql-docs';
import { implement } from '../routes';
import { loadSpace, permissionOf, projectItemOf, requireIssue } from '../space';
import { updateConfig } from './spaces';

const NODES_PER_READ = 100;
type CoverNode = { id?: string; projectItems?: { nodes: ({ project: { id: string } | null } | null)[] } } | null;

implement('PUT /items/:iid/cover', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, body.sid, [params.iid]);
	if (permissionOf(s.project, session) === 'read') throw forbidden('You need write access to this space to change card covers');
	const issue = requireIssue(s, params.iid);
	if (!projectItemOf(s, issue)) throw notFound('This item is not in the space');

	// Which other entries still belong to items in this space: deleted issues read as null, moved ones are in
	// another Project. At most MAX_COVERS ids, in requests of 100 (GitHub's limit for `nodes`).
	const others = Object.keys(s.config.covers ?? {}).filter((id) => id !== params.iid);
	const gone = new Set<string>();
	for (let i = 0; i < others.length; i += NODES_PER_READ) {
		const ids = others.slice(i, i + NODES_PER_READ);
		const d = await s.github.graphql<{ nodes: CoverNode[] }>(DOCS.CoverItems, { ids }, { allowPartial: true });
		ids.forEach((id, k) => {
			const n = d.nodes?.[k];
			if (!n?.id || !n.projectItems?.nodes.some((p) => p?.project?.id === s.project.id)) gone.add(id);
		});
	}

	try {
		const config = await updateConfig(c, s, (cfg) => ({ ...cfg, covers: setCoverEntry(cfg.covers, params.iid, body.cover, (id) => gone.has(id)) }));
		return { rev: config.rev, covers: config.covers ?? {} };
	} catch (e) {
		if (e instanceof CoverMapFull) throw new HttpError(409, 'covers_full', e.message);
		throw e;
	}
});
