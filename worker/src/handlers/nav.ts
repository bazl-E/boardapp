import { ATTACHMENT_FILE_RE, ATTACHMENTS_BRANCH, toAttachment } from '@boardapp/shared/attachments';
import { MAX_STARS, type SpaceAttachment, type Star } from '@boardapp/shared/nav';
import { gh, mapLimit } from '../ctx';
import { HttpError } from '../errors';
import { GitHubError } from '../github';
import { implement } from '../routes';
import { getSpaceRow, repoParts } from '../space';

/* ---------- stars (D1, per person) ---------- */

interface StarRow {
	kind: Star['kind'];
	target_id: string;
	space_id: string;
	item_key: string | null;
	title: string | null;
	created_at: string;
}
const toStar = (r: StarRow): Star => ({ kind: r.kind, targetId: r.target_id, spaceId: r.space_id, key: r.item_key, title: r.title, createdAt: r.created_at });

implement('GET /me/stars', async (c, { session }) => {
	const r = await c.env.DB.prepare('select kind, target_id, space_id, item_key, title, created_at from stars where user_id = ?1 order by created_at desc')
		.bind(session.user.id)
		.all<StarRow>();
	return { stars: r.results.map(toStar) };
});

implement('PUT /me/stars', async (c, { body, session }) => {
	// The space must be one the app knows (404 otherwise); a space star points at the space itself.
	await getSpaceRow(c, body.spaceId);
	if (body.kind === 'space' && body.targetId !== body.spaceId) throw new HttpError(400, 'invalid', 'A space star names the space as its target');
	const count = await c.env.DB.prepare('select count(*) as n from stars where user_id = ?1').bind(session.user.id).first<{ n: number }>();
	const exists = await c.env.DB.prepare('select 1 as x from stars where user_id = ?1 and kind = ?2 and target_id = ?3').bind(session.user.id, body.kind, body.targetId).first();
	if (!exists && (count?.n ?? 0) >= MAX_STARS) throw new HttpError(409, 'conflict', `You can star up to ${MAX_STARS} spaces and items. Remove a star first.`);
	const row = await c.env.DB.prepare(
		`insert into stars (user_id, kind, target_id, space_id, item_key, title) values (?1, ?2, ?3, ?4, ?5, ?6)
		 on conflict (user_id, kind, target_id) do update set space_id = excluded.space_id, item_key = excluded.item_key, title = excluded.title
		 returning kind, target_id, space_id, item_key, title, created_at`
	)
		.bind(session.user.id, body.kind, body.targetId, body.spaceId, body.kind === 'item' ? (body.key ?? null) : null, body.title ?? null)
		.first<StarRow>();
	return toStar(row!);
});

implement('DELETE /me/stars', async (c, { body, session }) => {
	await c.env.DB.prepare('delete from stars where user_id = ?1 and kind = ?2 and target_id = ?3').bind(session.user.id, body.kind, body.targetId).run();
	return null;
});

/* ---------- attachments of a whole space (Attachments tab) ---------- */

interface TreeEntry {
	path: string;
	type: string;
	size?: number;
}
const MAX_REPOS = 10;
const ITEM_FILE = /^items\/(\d+)\/([^/]+)$/;

/**
 * Every attachment on the `boardapp-attachments` branch of the space's repositories (one git tree read per
 * repository, at most 10). GitHub checks read access with the person's own token; a repository without the
 * branch has no attachments.
 */
implement('GET /spaces/:sid/attachments', async (c, { params, session }) => {
	const { repos } = await getSpaceRow(c, params.sid);
	const github = gh(session);
	let partial = repos.length > MAX_REPOS;
	const lists = await mapLimit(repos.slice(0, MAX_REPOS), 4, async (r): Promise<SpaceAttachment[]> => {
		const { owner, name } = repoParts(r.repo_full_name);
		let tree: { tree: TreeEntry[]; truncated: boolean };
		try {
			tree = await github.rest('GET', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/trees/${ATTACHMENTS_BRANCH}?recursive=1`);
		} catch (e) {
			if (e instanceof GitHubError && (e.status === 404 || e.status === 409)) return [];
			throw e;
		}
		if (tree.truncated) partial = true;
		const out: SpaceAttachment[] = [];
		for (const t of tree.tree ?? []) {
			if (t.type !== 'blob') continue;
			const m = ITEM_FILE.exec(t.path);
			if (!m || !ATTACHMENT_FILE_RE.test(m[2]!)) continue;
			const n = Number(m[1]);
			out.push({ ...toAttachment(owner, name, n, m[2]!, t.size ?? 0), repo: `${owner}/${name}`, number: n });
		}
		return out;
	});
	return { attachments: lists.flat(), partial };
});
