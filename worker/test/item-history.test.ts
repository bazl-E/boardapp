import { afterEach, describe, expect, it, vi } from 'vitest';
import { historyEvents } from '../src/history';
import { issue, project, seedSpace } from './fixtures';
import { call, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const actor = { login: 'bob', avatarUrl: null };
const ref = (n: number) => ({ id: `I_${n}`, number: n, title: `T${n}`, state: 'OPEN', repository: { id: 'R_1', nameWithOwner: 'acme/web' }, issueType: null });

describe('historyEvents (row 90)', () => {
	it('maps every timeline event type to from and to values, oldest first', () => {
		const at = (d: number) => `2026-12-0${d}T10:00:00Z`;
		const out = historyEvents(
			[
				{ __typename: 'UnassignedEvent', createdAt: at(3), actor, assignee: { login: 'carol' } },
				{ __typename: 'AssignedEvent', createdAt: at(2), actor, assignee: { login: 'carol' } },
				{ __typename: 'LabeledEvent', createdAt: at(2), actor, label: { name: 'bug' } },
				{ __typename: 'UnlabeledEvent', createdAt: at(4), actor, label: { name: 'bug' } },
				{ __typename: 'RenamedTitleEvent', createdAt: at(5), actor, previousTitle: 'Old', currentTitle: 'New' },
				{ __typename: 'MilestonedEvent', createdAt: at(5), actor, milestoneTitle: 'v1' },
				{ __typename: 'DemilestonedEvent', createdAt: at(6), actor, milestoneTitle: 'v1' },
				{ __typename: 'ClosedEvent', createdAt: at(7), actor: null, stateReason: 'NOT_PLANNED' },
				{ __typename: 'ReopenedEvent', createdAt: at(8), actor },
				{ __typename: 'ParentIssueAddedEvent', createdAt: at(8), actor, parent: { id: 'I_7' } },
				{ __typename: 'ParentIssueRemovedEvent', createdAt: at(9), actor, parent: { id: 'I_7' } }
			],
			(p) => (p.id === 'I_7' ? 'APP-7' : p.id)
		);
		expect(out.map((e) => [e.kind, e.from, e.to])).toEqual([
			['assigned', null, 'carol'],
			['labeled', null, 'bug'],
			['unassigned', 'carol', null],
			['unlabeled', 'bug', null],
			['renamed', 'Old', 'New'],
			['milestoned', null, 'v1'],
			['demilestoned', 'v1', null],
			['closed', null, 'NOT_PLANNED'],
			['reopened', null, null],
			['parentAdded', null, 'APP-7'],
			['parentRemoved', 'APP-7', null]
		]);
		expect(out[0]!.actor).toEqual({ login: 'bob', avatarUrl: null });
		expect(out.find((e) => e.kind === 'closed')!.actor).toBeNull();
	});

	it('skips unknown types, nulls and events whose subject is gone; a close without a reason is COMPLETED', () => {
		const out = historyEvents(
			[null, { __typename: 'MentionedEvent', createdAt: 't' }, { __typename: 'AssignedEvent', createdAt: 't', assignee: null }, { __typename: 'LabeledEvent' }, { __typename: 'ClosedEvent', createdAt: 't' }],
			(p) => p.id
		);
		expect(out).toEqual([{ kind: 'closed', at: 't', actor: null, from: null, to: 'COMPLETED' }]);
		expect(historyEvents(undefined, (p) => p.id)).toEqual([]);
	});
});

describe('GET /items/:iid history', () => {
	it('reads the other timeline events in the same detail call and names the parent by key', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		const gh = mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1, { statusId: 'st_prog' })] })
			.graphql('ItemDetail', {
				node: {
					body: '',
					bodyHTML: '',
					createdAt: '2026-12-01T00:00:00Z',
					url: 'https://github.com/acme/web/issues/1',
					viewerCanUpdate: true,
					author: actor,
					parent: null,
					subIssues: { nodes: [] },
					blockedBy: { nodes: [] },
					blocking: { nodes: [] },
					timelineItems: { nodes: [] },
					events: {
						nodes: [
							{ __typename: 'AssignedEvent', createdAt: '2026-12-02T00:00:00Z', actor, assignee: { login: 'carol' } },
							{ __typename: 'LabeledEvent', createdAt: '2026-12-03T00:00:00Z', actor, label: { name: 'ux' } },
							{ __typename: 'ParentIssueAddedEvent', createdAt: '2026-12-04T00:00:00Z', actor, parent: ref(7) }
						]
					}
				}
			});
		const res = await call(`/api/items/I_1?sid=${sid}`, { cookie });
		expect(res.status).toBe(200);
		const d = (await res.json()) as { events: { kind: string; from: string | null; to: string | null }[] };
		expect(d.events.map((e) => [e.kind, e.to])).toEqual([
			['assigned', 'carol'],
			['labeled', 'ux'],
			['parentAdded', 'APP-7']
		]);
		// One GraphQL call for the whole detail, with the history alias in it.
		const q = gh.gqlCalls('ItemDetail');
		expect(q).toHaveLength(1);
		expect(q[0]!.query).toContain('events: timelineItems(last: 100');
	});

	it('the fallback detail has no events (an empty list)', async () => {
		const { cookie, userId } = await signIn('alice');
		const sid = await seedSpace(userId);
		mockGitHub()
			.graphql('Space', { project: project(), issues: [issue(1)] })
			.graphql('ItemDetail', new Response(JSON.stringify({ errors: [{ message: "Field 'blockedBy' doesn't exist on type 'Issue'" }] })))
			.graphql('ItemDetailMin', { node: { body: '', bodyHTML: '', createdAt: 't', url: 'u', viewerCanUpdate: true, author: null, parent: null, subIssues: { nodes: [] }, timelineItems: { nodes: [] } } });
		const res = await call(`/api/items/I_1?sid=${sid}`, { cookie });
		expect(((await res.json()) as { events: unknown[] }).events).toEqual([]);
	});
});
