// Mock side of the workflow rules: the same 409 the Worker sends for a move the workflow does not allow.
import type { StatusOption } from '@boardapp/shared';
import { allowedTargets } from '@boardapp/shared/workflow';
import { MockError } from './server';

export function workflowBlocked(s: { statuses: StatusOption[]; config: Parameters<typeof allowedTargets>[0] }, from: string | null, to: string) {
	const name = (id: string | null) => (id ? (s.statuses.find((x) => x.id === id)?.name ?? id) : 'no status');
	const allowed = allowedTargets(s.config, null, from);
	return Object.assign(new MockError(409, 'workflow_blocked', `The workflow does not allow moving from "${name(from)}" to "${name(to)}"`), {
		details: { from, to, allowed: allowed === 'all' ? [] : [...allowed] }
	});
}
