import { DOCS } from '../gql-docs';
import { gh } from '../ctx';
import { forbidden, invalid, notFound } from '../errors';
import { implement } from '../routes';
import { getSpaceRow, loadSpace, permissionOf, requireIssue, requireProjectItem } from '../space';
import { roomPresence } from '../space-room';

interface Votes {
	node: { id: string; reactionGroups: { content: string; viewerHasReacted: boolean; reactors: { totalCount: number } }[] | null } | null;
}

/** Vote count (+1 reactions) and whether the viewer voted. */
export function votesOf(d: Votes): { votes: number; voted: boolean } {
	const g = d.node?.reactionGroups?.find((x) => x.content === 'THUMBS_UP');
	return { votes: g?.reactors.totalCount ?? 0, voted: !!g?.viewerHasReacted };
}

implement('GET /items/:iid/social', async (c, { params, query, session }) => {
	const s = await loadSpace(c, session, query.sid, [params.iid]);
	requireProjectItem(s, requireIssue(s, params.iid));
	const [votes, rows] = await Promise.all([
		s.github.graphql<Votes>(DOCS.ItemVotes, { id: params.iid }),
		c.env.DB.prepare('select u.login, u.name, u.avatar_url from watches w join users u on u.id = w.user_id where w.issue_node_id = ?1 order by u.login')
			.bind(params.iid)
			.all<{ login: string; name: string | null; avatar_url: string | null }>()
	]);
	return { watchers: (rows.results ?? []).map((r) => ({ login: r.login, name: r.name, avatarUrl: r.avatar_url })), ...votesOf(votes) };
});

implement('PUT /items/:iid/vote', async (_c, { params, session }) => {
	await gh(session).graphql(DOCS.React, { id: params.iid, content: 'THUMBS_UP' });
	return { ok: true as const };
});
implement('DELETE /items/:iid/vote', async (_c, { params, session }) => {
	await gh(session).graphql(DOCS.Unreact, { id: params.iid, content: 'THUMBS_UP' });
	return { ok: true as const };
});

/** Presence: a heartbeat from the item view (every 20 s); returns who else has the item open. */
implement('PUT /items/:iid/presence', async (c, { params, body, session }) => {
	const { row } = await getSpaceRow(c, body.sid);
	const d = await gh(session).graphql<{ node: { id: string } | null }>(DOCS.CanRead, { id: row.project_node_id }, { allowPartial: true });
	if (!d.node?.id) throw notFound('You cannot open this space');
	const u = session.user;
	// View history for lastViewed and workItemHistory(): one row per person and item, refreshed at most once a minute.
	const now = new Date();
	await c.env.DB.prepare(
		`insert into item_views (user_id, issue_node_id, viewed_at) values (?1, ?2, ?3)
		 on conflict (user_id, issue_node_id) do update set viewed_at = excluded.viewed_at
		 where item_views.viewed_at < ?4`
	)
		.bind(u.id, params.iid, now.toISOString(), new Date(now.getTime() - 60_000).toISOString())
		.run();
	const viewers = await roomPresence(c.env, row.id, { itemId: params.iid, login: u.login, name: u.name, avatarUrl: u.avatarUrl, leave: body.leave });
	return { viewers };
});

/** Adding or removing someone else: write access to the space, the item in the space, the person known to the app. */
async function otherWatcher(c: Parameters<Parameters<typeof implement>[1]>[0], session: Parameters<typeof loadSpace>[1], sid: string, iid: string, login: string) {
	const s = await loadSpace(c, session, sid, [iid]);
	requireProjectItem(s, requireIssue(s, iid));
	if (permissionOf(s.project, session) === 'read') throw forbidden('You need write access to change who watches this item');
	const u = await c.env.DB.prepare('select id from users where lower(login) = lower(?1)').bind(login).first<{ id: string }>();
	if (!u) throw invalid(`${login} has not signed in to the app yet`);
	return u.id;
}

implement('PUT /items/:iid/watchers', async (c, { params, body, session }) => {
	const uid = await otherWatcher(c, session, body.sid, params.iid, body.login);
	await c.env.DB.prepare('insert or ignore into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(uid, body.sid, params.iid).run();
	return { ok: true as const };
});
implement('DELETE /items/:iid/watchers', async (c, { params, body, session }) => {
	const uid = await otherWatcher(c, session, body.sid, params.iid, body.login);
	await c.env.DB.prepare('delete from watches where user_id = ?1 and issue_node_id = ?2').bind(uid, params.iid).run();
	return { ok: true as const };
});
