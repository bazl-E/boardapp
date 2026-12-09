import { describe, expect, it } from 'vitest';
import { parse } from '@boardapp/shared/query/index';
import { historyFromTimeline, usesHistory } from '../src/handlers/live';

describe('search history for WAS and CHANGED', () => {
	it('maps timeline events to history', () => {
		expect(
			historyFromTimeline([
				{ __typename: 'AssignedEvent', createdAt: '2026-12-01T00:00:00Z', actor: { login: 'alex' }, assignee: { login: 'riya' } },
				{ __typename: 'UnlabeledEvent', createdAt: '2026-12-02T00:00:00Z', actor: { login: 'alex' }, label: { name: 'bug' } },
				{ __typename: 'ProjectV2ItemStatusChangedEvent', createdAt: '2026-12-03T00:00:00Z', actor: null, previousStatus: 'To Do', status: 'Done' },
				{ __typename: 'CrossReferencedEvent' }
			])
		).toEqual([
			{ field: 'assignee', from: null, to: 'riya', by: 'alex', at: '2026-12-01T00:00:00Z' },
			{ field: 'labels', from: 'bug', to: null, by: 'alex', at: '2026-12-02T00:00:00Z' },
			{ field: 'status', from: 'To Do', to: 'Done', by: null, at: '2026-12-03T00:00:00Z' }
		]);
	});
	it('reads the timeline only for queries that use WAS or CHANGED', () => {
		expect(usesHistory(parse('status WAS Done AND type = Bug'))).toBe(true);
		expect(usesHistory(parse('NOT (assignee CHANGED)'))).toBe(true);
		expect(usesHistory(parse('status = Done'))).toBe(false);
	});
});
