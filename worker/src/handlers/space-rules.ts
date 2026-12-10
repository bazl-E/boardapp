/**
 * Per-space notification rules (PLATFORM round 4). Anyone in the space can read them; only space admins
 * (GitHub's answer for the caller) can change them. notify.ts applies them on top of personal preferences.
 */
import type { SpaceNotificationRules } from '@boardapp/shared/notifyRules';
import { parseList, parseRules, type RulesRow } from '../notify-rules';
import { forbidden } from '../errors';
import { implement } from '../routes';
import { loadSpace, permissionOf } from '../space';

implement('GET /spaces/:sid/notification-rules', async (c, { params, session }) => {
	// Reading needs access to the space on GitHub, like every other space route.
	await loadSpace(c, session, params.sid);
	const r = await c.env.DB.prepare('select rules, admins, github_changes, updated_by, updated_at from space_notification_rules where space_id = ?1').bind(params.sid).first<RulesRow>();
	return { rules: parseRules(r?.rules), admins: parseList(r?.admins), githubChanges: r?.github_changes !== 0, updatedBy: r?.updated_by ?? null, updatedAt: r?.updated_at ?? null };
});

implement('PUT /spaces/:sid/notification-rules', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	if (permissionOf(s.project, session) !== 'admin') throw forbidden('Only space admins can change notification rules');
	// Space admins: the owner of a personal Project, plus admins of the space's first repo (GitHub decides; best effort).
	const admins = new Set<string>([session.user.login]);
	if (s.project.owner.__typename === 'User') admins.add(s.project.owner.login);
	const repo = s.repos[0]?.repo_full_name;
	if (repo) {
		const list = await s.github.rest<{ login: string }[]>('GET', `/repos/${repo}/collaborators?permission=admin&per_page=100`).catch(() => []);
		for (const u of list) if (u?.login) admins.add(u.login);
	}
	const now = new Date().toISOString();
	// "Notify about changes made on github.com" and the rules: each left out keeps the saved value (on and none when never saved).
	const prev = await c.env.DB.prepare('select rules, github_changes from space_notification_rules where space_id = ?1').bind(params.sid).first<{ rules: string; github_changes: number }>();
	const githubChanges = body.githubChanges ?? prev?.github_changes !== 0;
	const rules = Object.fromEntries(
		Object.entries(body.rules ?? parseRules(prev?.rules)).map(([k, v]) => [k, { ...v!, users: [...new Set(v!.users.map((u) => u.toLowerCase()))] }])
	) as SpaceNotificationRules['rules'];
	await c.env.DB.prepare(
		`insert into space_notification_rules (space_id, rules, admins, github_changes, updated_by, updated_at) values (?1, ?2, ?3, ?4, ?5, ?6)
		 on conflict (space_id) do update set rules = excluded.rules, admins = excluded.admins, github_changes = excluded.github_changes,
		   updated_by = excluded.updated_by, updated_at = excluded.updated_at`
	)
		.bind(params.sid, JSON.stringify(rules), JSON.stringify([...admins]), githubChanges ? 1 : 0, session.user.login, now)
		.run();
	return { rules, admins: [...admins], githubChanges, updatedBy: session.user.login, updatedAt: now };
});
