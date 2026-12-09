// Private dashboards: one person's own dashboards per space, in D1 (migration 0006). No GitHub calls.
// Shared dashboards are part of the space config and change through PATCH /spaces/:sid/config (admins).
import { Dashboard } from '@boardapp/shared/domain';
import { MAX_PRIVATE_DASHBOARDS } from '@boardapp/shared/reports/dashboards';
import { HttpError } from '../errors';
import { implement } from '../routes';
import { getSpaceRow } from '../space';

implement('GET /spaces/:sid/dashboards', async (c, { params, session }) => {
	const r = await c.env.DB.prepare('select body from dashboards where user_id = ?1 and space_id = ?2 order by updated_at')
		.bind(session.user.id, params.sid)
		.all<{ body: string }>();
	const dashboards = [];
	for (const row of r.results) {
		try {
			const d = Dashboard.safeParse(JSON.parse(row.body));
			if (d.success) dashboards.push(d.data);
		} catch {
			/* a row that no longer parses is skipped */
		}
	}
	return { dashboards };
});

implement('PUT /spaces/:sid/dashboards/:did', async (c, { params, body, session }) => {
	await getSpaceRow(c, params.sid);
	if (body.id !== params.did) throw new HttpError(400, 'invalid', 'The dashboard id does not match the path');
	const count = await c.env.DB.prepare('select count(*) as n from dashboards where user_id = ?1 and space_id = ?2 and id <> ?3')
		.bind(session.user.id, params.sid, params.did)
		.first<{ n: number }>();
	if ((count?.n ?? 0) >= MAX_PRIVATE_DASHBOARDS) throw new HttpError(400, 'too_many', `You can keep up to ${MAX_PRIVATE_DASHBOARDS} private dashboards in a space`);
	const text = JSON.stringify(body);
	if (text.length > 60_000) throw new HttpError(400, 'too_large', 'This dashboard is too large to save');
	await c.env.DB.prepare(
		`insert into dashboards (id, user_id, space_id, body) values (?1, ?2, ?3, ?4)
		 on conflict (user_id, space_id, id) do update set body = excluded.body, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
	)
		.bind(params.did, session.user.id, params.sid, text)
		.run();
	return body;
});

implement('DELETE /spaces/:sid/dashboards/:did', async (c, { params, session }) => {
	await c.env.DB.prepare('delete from dashboards where user_id = ?1 and space_id = ?2 and id = ?3').bind(session.user.id, params.sid, params.did).run();
	return null;
});
