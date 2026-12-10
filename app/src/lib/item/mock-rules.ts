// Mock side of the workflow transition rules: the same checks and 409s as worker/src/workflowGuard.ts, wrapped
// around the mock's status writes (PATCH fields, rank, batch). The mover is the signed-in mock user.
import type { TransitionInput } from '@boardapp/shared/workflow';
import { checkMove, repoRole } from '@boardapp/shared/workflow';
import { missingOnItem } from '@boardapp/shared/fieldRules';
import { MockError, type MockServer } from '../mock/mockServer';
import { ME, type MockItem } from '../mock/seed';

type Space = ReturnType<MockServer['st']>;
type Handler = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;

/** Throws the Worker's 409 for a move the rules refuse; returns what to do after the move. */
export function mockRuleCheck(s: Space, it: MockItem, to: string | null | undefined, input?: TransitionInput | null) {
	if (!to || to === it.statusId) return null;
	const toDone = s.statuses.find((x) => x.id === to)?.category === 'done';
	const missingRequired = toDone ? missingOnItem(s.config, it.type, { ...it, body: undefined }) : [];
	if (!s.config.workflow.rules?.length && !missingRequired.length) return null;
	const name = (id: string | null) => (id ? (s.statuses.find((x) => x.id === id)?.name ?? id) : 'no status');
	const repo = s.repos.find((r) => r.id === it.repo);
	const r = checkMove(s.config, {
		type: it.type,
		from: it.statusId,
		to,
		fromName: name(it.statusId),
		toName: name(to),
		toDone,
		role: repo?.viewerPermission ? repoRole(repo.viewerPermission) : s.permission === 'read' ? null : s.permission,
		login: ME.login,
		reporter: it.author?.login ?? null,
		hasAssignee: it.assignees.length > 0,
		input,
		missingRequired
	});
	if (!r.ok) throw Object.assign(new MockError(409, r.code, r.message), { details: { from: it.statusId, to, missing: r.missing, ...(r.code === 'required_fields' ? { required: r.required } : {}) } });
	return { assign: r.assign, comment: input?.comment?.trim() || null, resolution: input?.resolution ?? null };
}

function applyPlan(server: MockServer, s: Space, it: MockItem, plan: ReturnType<typeof mockRuleCheck>) {
	if (!plan) return;
	if (plan.assign && !it.assignees.some((a) => a.login === plan.assign)) server.setAssignees(it, [...it.assignees.map((a) => a.login), plan.assign]);
	if (plan.comment) server.routes['POST /items/:iid/comments']!({ params: { iid: it.id }, query: {}, body: { sid: s.space.id, body: plan.comment } });
	if (plan.resolution === 'not_planned' && it.state === 'CLOSED') it.stateReason = 'NOT_PLANNED';
}

export function installRulesMock(server: MockServer): void {
	const r = server.routes as Record<string, Handler>;
	const wrap = (key: string, statusOf: (body: any) => string | null | undefined) => {
		const orig = r[key]!;
		r[key] = (i) => {
			const { s, it } = server.findItem(i.params.iid!);
			const plan = mockRuleCheck(s, it, statusOf(i.body), i.body.transition);
			const out = orig(i);
			applyPlan(server, s, it, plan);
			return plan ? { ...(out as object), ...server.toItem(s, it), position: (out as { position: number }).position } : out;
		};
	};
	wrap('PATCH /items/:iid/fields', (b) => (b.field === 'status' ? b.value : null));
	wrap('POST /items/:iid/rank', (b) => b.statusOptionId);

	// Batch: an op a rule refuses fails on its own (like the Worker); assign on move runs after the batch.
	const batch = r['POST /batch']!;
	r['POST /batch'] = (i) => {
		const s = server.st(i.body.sid);
		const plans = new Map<number, ReturnType<typeof mockRuleCheck>>();
		const refused = new Map<number, string>();
		(i.body.ops as any[]).forEach((op, n) => {
			const it = s.items.find((x) => x.id === op.itemId);
			if (!it || op.op !== 'field' || op.write.field !== 'status') return;
			try {
				plans.set(n, mockRuleCheck(s, it, op.write.value));
			} catch (e) {
				refused.set(n, (e as Error).message);
			}
		});
		if (!refused.size && !plans.size) return batch(i);
		const keep = (i.body.ops as any[]).filter((_, n) => !refused.has(n));
		const out = (keep.length ? batch({ ...i, body: { ...i.body, ops: keep } }) : { results: [] }) as { results: { ok: boolean; item?: unknown; error?: string }[]; retryAfter?: number };
		const results: { ok: boolean; item?: unknown; error?: string }[] = [];
		let k = 0;
		(i.body.ops as any[]).forEach((op, n) => {
			if (refused.has(n)) return void results.push({ ok: false, error: refused.get(n) });
			const res = out.results[k++]!;
			const it = s.items.find((x) => x.id === op.itemId);
			if (res.ok && it && plans.get(n)) {
				applyPlan(server, s, it, plans.get(n)!);
				res.item = server.toItem(s, it);
			}
			results.push(res);
		});
		return { ...out, results };
	};
}
