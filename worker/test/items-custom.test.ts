import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, issue, itemsPage, project, seedSpace } from './fixtures';
import { call, mockGitHub, signIn } from './helpers';
import { customFields, customValue } from '../src/handlers/items-custom';

afterEach(() => vi.unstubAllGlobals());

const EXTRA = [
	{ __typename: 'ProjectV2Field', id: 'F_title', name: 'Title', dataType: 'TITLE' },
	{ __typename: 'ProjectV2Field', id: 'F_env', name: 'Environment', dataType: 'TEXT' },
	{ __typename: 'ProjectV2Field', id: 'F_cost', name: 'Cost', dataType: 'NUMBER' },
	{ __typename: 'ProjectV2SingleSelectField', id: 'F_team', name: 'Team', dataType: 'SINGLE_SELECT', options: [{ id: 'o_web', name: 'Web', color: 'BLUE', description: '' }] }
];
function projectWithExtra() {
	const p = project();
	return { ...p, fields: { nodes: [...p.fields.nodes, ...EXTRA] } };
}

describe('custom fields', () => {
	it('lists only fields the space did not create, of the supported types', () => {
		const f = customFields(config(), projectWithExtra().fields.nodes as never);
		expect(f.map((x) => [x.id, x.dataType])).toEqual([
			['F_env', 'TEXT'],
			['F_cost', 'NUMBER'],
			['F_team', 'SINGLE_SELECT']
		]);
		expect(f[2]!.options).toEqual([{ id: 'o_web', name: 'Web', color: 'BLUE' }]);
	});

	it('checks values against the field type', () => {
		const [env, cost, team] = customFields(config(), projectWithExtra().fields.nodes as never);
		expect(customValue(env!, 'prod')).toEqual({ text: 'prod' });
		expect(customValue(cost!, '12.5')).toEqual({ number: 12.5 });
		expect(() => customValue(cost!, 'abc')).toThrow();
		expect(customValue(team!, 'o_web')).toEqual({ singleSelectOptionId: 'o_web' });
		expect(() => customValue(team!, 'o_nope')).toThrow();
	});

	it('items carry custom values; text only from TEXT fields', async () => {
		const { cookie, userId } = await signIn('custom-1');
		const sid = await seedSpace(userId);
		const it1 = issue(1, { statusId: 'st_todo' });
		it1.projectItems.nodes[0]!.fieldValues.nodes.push(
			{ __typename: 'ProjectV2ItemFieldTextValue', text: 'Issue 1', field: { id: 'F_title', dataType: 'TITLE' } },
			{ __typename: 'ProjectV2ItemFieldTextValue', text: 'prod', field: { id: 'F_env', dataType: 'TEXT' } },
			{ __typename: 'ProjectV2ItemFieldNumberValue', number: 3, field: { id: 'F_cost' } }
		);
		mockGitHub().graphql('Space', { project: projectWithExtra(), issues: [] }).graphql('Items', itemsPage([it1]));
		const res = await call(`/api/spaces/${sid}/items`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { items: { custom?: Record<string, unknown> }[] };
		expect(d.items[0]!.custom).toEqual({ F_env: 'prod', F_cost: 3 });
	});

	it('PUT sets and clears a value', async () => {
		const { cookie, userId } = await signIn('custom-2');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: projectWithExtra(), issues: [issue(1)] }, { project: projectWithExtra(), issues: [issue(1)] })
			.graphql('SetCustomValue', { updateProjectV2ItemFieldValue: { clientMutationId: null } })
			.graphql('ClearCustomValue', { clearProjectV2ItemFieldValue: { clientMutationId: null } });
		gh.graphql('Issue', { node: issue(1) }, { node: issue(1) });
		const put = (value: unknown) => call('/api/items/I_1/custom/F_team', { cookie, method: 'PUT', body: JSON.stringify({ sid, value }) });
		expect((await put('o_web')).status).toBe(200);
		expect(gh.gqlCalls('SetCustomValue')[0]!.variables).toMatchObject({ field: 'F_team', item: 'PVTI_1', value: { singleSelectOptionId: 'o_web' } });
		expect((await put(null)).status).toBe(200);
		expect(gh.gqlCalls('ClearCustomValue')).toHaveLength(1);
		expect((await call('/api/items/I_1/custom/F_status', { cookie, method: 'PUT', body: JSON.stringify({ sid, value: 'st_done' }) })).status).toBe(404);
	});
});
