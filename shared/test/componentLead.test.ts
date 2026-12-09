import { describe, expect, it } from 'vitest';
import { componentAssignee } from '../src/componentLead';

describe('componentAssignee', () => {
	const comps = { API: { lead: 'ann' }, Web: { lead: null, defaultAssignee: 'bob' }, Docs: {} };
	it('picks the lead of the first component that has one', () => {
		expect(componentAssignee(comps, ['bug', 'component:api', 'component:Web'])).toBe('ann');
	});
	it('falls back to the default assignee, and skips components with neither', () => {
		expect(componentAssignee(comps, ['component:Docs', 'component:Web'])).toBe('bob');
	});
	it('returns null without component labels', () => {
		expect(componentAssignee(comps, ['bug'])).toBeNull();
		expect(componentAssignee(undefined, ['component:API'])).toBeNull();
	});
});
