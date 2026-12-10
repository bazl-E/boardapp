/**
 * Space admin routes added in feature round 3: removing a space from the app.
 * Removing deletes our README config block and our D1 rows only; the GitHub Project, its fields and the
 * issues stay as they are.
 */
import { removeConfigBlock } from '@boardapp/shared/config';
import { DOCS } from '../gql-docs';
import { forbidden, notFound } from '../errors';
import { implement } from '../routes';
import { loadSpace, permissionOf } from '../space';

implement('DELETE /spaces/:sid', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	if (permissionOf(s.project, session) !== 'admin') throw forbidden('Only space admins can remove a space');
	// Read the README again right before the write: text the team added on github.com since this request
	// loaded the space must survive (only our block goes).
	const fresh = await s.github.graphql<{ node: { id?: string; readme?: string | null } | null }>(DOCS.ProjectReadme, { pid: s.project.id });
	if (!fresh.node?.id) throw notFound('You cannot open this space on GitHub, or the Project was deleted');
	await s.github.graphql(DOCS.UpdateReadme, { pid: s.project.id, readme: removeConfigBlock(fresh.node.readme ?? null) });
	// Webhooks we registered: best effort, a missing hook or missing access must not block the removal.
	for (const r of s.repos) {
		if (r.webhook_id) await s.github.rest('DELETE', `/repos/${r.repo_full_name}/hooks/${r.webhook_id}`).catch(() => undefined);
	}
	const db = c.env.DB;
	const id = s.row.id;
	await db.batch([
		db.prepare('delete from watches where space_id = ?1').bind(id),
		db.prepare('delete from notifications where space_id = ?1').bind(id),
		db.prepare('update saved_filters set space_id = null where space_id = ?1').bind(id),
		db.prepare('delete from repo_sync where space_id = ?1').bind(id),
		// Consent to act as someone ends with the space (the cron and webhooks must never find it again).
		db.prepare('delete from automation_consent where space_id = ?1').bind(id),
		db.prepare('delete from space_repos where space_id = ?1').bind(id),
		db.prepare('delete from spaces where id = ?1').bind(id)
	]);
	return null;
});
