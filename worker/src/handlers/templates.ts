/**
 * Custom space templates (PLATFORM round 4): save a space's setup as a personal template; list built-in and saved
 * ones for the create space flow. Saving reads the space with the caller's own token (they must be able to open it).
 */
import { BUILT_IN_TEMPLATES, MAX_TEMPLATES, TemplateBody, templateFromSpace, type SpaceTemplate } from '@boardapp/shared/templates';
import type { Env } from '../env';
import { HttpError, notFound } from '../errors';
import { implement } from '../routes';
import { loadSpace, priorities, statuses } from '../space';
import { customFields } from './items-custom';

interface TemplateRow {
	id: string;
	name: string;
	description: string | null;
	body: string;
}

function toTemplate(r: TemplateRow): SpaceTemplate | null {
	try {
		const body = TemplateBody.safeParse(JSON.parse(r.body));
		return body.success ? { id: r.id, name: r.name, description: r.description, builtIn: false, body: body.data } : null;
	} catch {
		return null;
	}
}

/** A built-in template, or one of this person's saved ones. Null when neither. */
export async function findTemplate(env: Env, userId: string, id: string): Promise<SpaceTemplate | null> {
	const b = BUILT_IN_TEMPLATES.find((t) => t.id === id);
	if (b) return b;
	const r = await env.DB.prepare('select id, name, description, body from space_templates where id = ?1 and user_id = ?2').bind(id, userId).first<TemplateRow>();
	return r ? toTemplate(r) : null;
}

implement('GET /me/space-templates', async (c, { session }) => {
	const r = await c.env.DB.prepare('select id, name, description, body from space_templates where user_id = ?1 order by name').bind(session.user.id).all<TemplateRow>();
	return { templates: [...BUILT_IN_TEMPLATES, ...r.results.map(toTemplate).filter((t): t is SpaceTemplate => !!t)] };
});

implement('POST /me/space-templates', async (c, { body, session }) => {
	const n = await c.env.DB.prepare('select count(*) as n from space_templates where user_id = ?1').bind(session.user.id).first<{ n: number }>();
	if ((n?.n ?? 0) >= MAX_TEMPLATES) throw new HttpError(409, 'conflict', `You can keep ${MAX_TEMPLATES} templates at most. Delete one first.`);
	const s = await loadSpace(c, session, body.sid);
	const tb = TemplateBody.parse(templateFromSpace({ config: s.config, statuses: statuses(s), priorities: priorities(s) }, customFields(s.config, s.project.fields.nodes)));
	const id = crypto.randomUUID();
	await c.env.DB.prepare('insert into space_templates (id, user_id, name, description, body) values (?1, ?2, ?3, ?4, ?5)')
		.bind(id, session.user.id, body.name.trim(), body.description ?? null, JSON.stringify(tb))
		.run()
		.catch((e) => {
			if (String(e).includes('UNIQUE')) throw new HttpError(409, 'conflict', 'You already have a template with that name');
			throw e;
		});
	return { id, name: body.name.trim(), description: body.description ?? null, builtIn: false, body: tb };
});

implement('DELETE /me/space-templates/:id', async (c, { params, session }) => {
	if (params.id.startsWith('builtin:')) throw new HttpError(400, 'invalid', 'Built-in templates cannot be deleted');
	const r = await c.env.DB.prepare('delete from space_templates where id = ?1 and user_id = ?2').bind(params.id, session.user.id).run();
	if (!r.meta.changes) throw notFound('Template not found');
	return null;
});
