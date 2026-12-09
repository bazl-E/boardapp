/**
 * Automation screen: consent for webhook automation and the automation log (see ../automation.ts).
 *
 * Consent is personal: `PUT` records the SIGNED-IN admin as the account webhook automation acts with; nobody can
 * name someone else. The D1 row is the authority; the config's `automation.actor` only shows it to the team.
 */
import { automationState, readConsent } from '../automation';
import { forbidden } from '../errors';
import { implement } from '../routes';
import { loadSpace, permissionOf } from '../space';
import { updateConfig } from './spaces';

implement('GET /spaces/:sid/automation', async (c, { params, session }) => {
	await loadSpace(c, session, params.sid); // the caller can open the space on GitHub
	return automationState(c.env, params.sid);
});

implement('PUT /spaces/:sid/automation/actor', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	if (permissionOf(s.project, session) !== 'admin') throw forbidden('Only space admins can run automation as themselves');
	const at = new Date().toISOString();
	await c.env.DB.prepare(
		`insert into automation_consent (space_id, user_id, login, consented_at) values (?1, ?2, ?3, ?4)
		 on conflict (space_id) do update set user_id = excluded.user_id, login = excluded.login, consented_at = excluded.consented_at`
	)
		.bind(s.row.id, session.user.id, session.user.login, at)
		.run();
	await updateConfig(c, s, (cfg) => ({ ...cfg, automation: { ...cfg.automation, actor: { login: session.user.login, consentedAt: at } } }));
	return automationState(c.env, s.row.id);
});

implement('DELETE /spaces/:sid/automation/actor', async (c, { params, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const consent = await readConsent(c.env, s.row.id);
	const isActor = consent?.userId === session.user.id;
	if (!isActor && permissionOf(s.project, session) !== 'admin') throw forbidden('Only space admins or the person automation runs as can turn it off');
	await c.env.DB.prepare('delete from automation_consent where space_id = ?1').bind(s.row.id).run();
	if (s.config.automation.actor) await updateConfig(c, s, (cfg) => ({ ...cfg, automation: { ...cfg.automation, actor: null } }));
	return automationState(c.env, s.row.id);
});
