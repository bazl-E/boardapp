/**
 * Organization work types (PLATFORM round 4): the native issue types of the organization that owns a space,
 * listed for everyone in the space and managed by organization admins (GitHub's viewerCanAdminister).
 * Personal accounts and non-admins get the list read-only with a note. GitHub has the last word on every write.
 */
import type { OrgWorkType, OrgWorkTypes } from '@boardapp/shared/orgTypes';
import { MAX_ORG_TYPES } from '@boardapp/shared/orgTypes';
import { conflict, forbidden, HttpError, invalid, notFound } from '../errors';
import { GitHubError } from '../github';
import { DOCS } from '../gql-docs';
import { implement } from '../routes';
import { loadSpace, type SpaceCtx } from '../space';

type Org = { id: string; login: string; viewerCanAdminister: boolean; issueTypes: { nodes: OrgWorkType[] } | null } | null;

const NOTE_USER = 'This space belongs to a personal account. Native work types are managed by organizations, so the types here are read-only.';
const NOTE_MEMBER = 'Only organization admins can add or change these types. Ask an admin of the organization.';

async function orgOf(s: SpaceCtx): Promise<Org> {
	const d = await s.github.graphql<{ organization: Org }>(DOCS.OrgIssueTypes, { login: s.project.owner.login }, { allowPartial: true });
	return d.organization;
}

const clean = (t: OrgWorkType): OrgWorkType => ({ id: t.id, name: t.name, color: t.color ?? null, description: t.description ?? null, isEnabled: t.isEnabled !== false });

async function list(s: SpaceCtx): Promise<OrgWorkTypes> {
	const owner = s.project.owner;
	if (owner.__typename !== 'Organization') return { owner: owner.login, ownerType: 'User', canManage: false, note: NOTE_USER, types: [] };
	const org = await orgOf(s);
	const types = (org?.issueTypes?.nodes ?? []).filter(Boolean).map(clean);
	const canManage = !!org?.viewerCanAdminister;
	return { owner: owner.login, ownerType: 'Organization', canManage, note: canManage ? null : NOTE_MEMBER, types };
}

/** The space's org, refusing anyone GitHub does not list as an organization admin. */
async function managed(s: SpaceCtx): Promise<{ org: NonNullable<Org>; types: OrgWorkType[] }> {
	if (s.project.owner.__typename !== 'Organization') throw forbidden(NOTE_USER);
	const org = await orgOf(s);
	if (!org?.viewerCanAdminister) throw forbidden(NOTE_MEMBER);
	return { org, types: (org.issueTypes?.nodes ?? []).filter(Boolean).map(clean) };
}

/** GitHub's refusal as a readable error (it validates names and limits too). */
function fromGitHub(e: unknown): never {
	if (e instanceof GitHubError && e.status !== 401 && e.status !== 429) throw new HttpError(422, 'github_refused', `GitHub refused the change: ${e.message}`);
	throw e;
}

implement('GET /spaces/:sid/org-work-types', async (c, { params, session }) => list(await loadSpace(c, session, params.sid)));

implement('POST /spaces/:sid/org-work-types', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const { org, types } = await managed(s);
	if (types.some((t) => t.name.toLowerCase() === body.name.toLowerCase())) throw conflict(`The organization already has a type called ${body.name}`);
	if (types.length >= MAX_ORG_TYPES) throw invalid(`An organization can have ${MAX_ORG_TYPES} work types at most`);
	try {
		const d = await s.github.graphql<{ createIssueType: { issueType: OrgWorkType | null } | null }>(DOCS.CreateIssueType, {
			input: { ownerId: org.id, name: body.name, color: body.color, description: body.description ?? null, isEnabled: true }
		});
		const t = d.createIssueType?.issueType;
		if (!t) throw new HttpError(502, 'github_error', 'GitHub did not return the new type');
		return clean(t);
	} catch (e) {
		fromGitHub(e);
	}
});

implement('PATCH /spaces/:sid/org-work-types/:tid', async (c, { params, body, session }) => {
	const s = await loadSpace(c, session, params.sid);
	const { types } = await managed(s);
	const cur = types.find((t) => t.id === params.tid);
	if (!cur) throw notFound('That work type is not one of the organization\'s');
	if (body.name && body.name.toLowerCase() !== cur.name.toLowerCase() && types.some((t) => t.id !== cur.id && t.name.toLowerCase() === body.name!.toLowerCase()))
		throw conflict(`The organization already has a type called ${body.name}`);
	const input: Record<string, unknown> = { issueTypeId: cur.id };
	for (const k of ['name', 'color', 'description', 'isEnabled'] as const) if (body[k] !== undefined) input[k] = body[k];
	try {
		const d = await s.github.graphql<{ updateIssueType: { issueType: OrgWorkType | null } | null }>(DOCS.UpdateIssueType, { input });
		const t = d.updateIssueType?.issueType;
		if (!t) throw new HttpError(502, 'github_error', 'GitHub did not return the type');
		return clean(t);
	} catch (e) {
		fromGitHub(e);
	}
});
