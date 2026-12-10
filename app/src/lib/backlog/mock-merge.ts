// Mock side of the bulk merge (POST /spaces/:sid/merge): the same planner and steps as the Worker
// (shared/src/merge.ts), applied to the mock's in-memory items.
import {
	duplicateComment,
	mergedBody,
	mergeSteps,
	planMerge,
	retargetRels,
	stepKind,
	summaryComment,
	withoutRels,
	type MergeSource
} from '@boardapp/shared';
import { MockError, type MockServer } from '../mock/mockServer';
import type { MockItem } from '../mock/seed';

type Handler = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;

export function installMergeMock(server: MockServer): void {
	const r = server.routes as unknown as Record<string, Handler>;
	r['POST /spaces/:sid/merge'] = ({ params, body }) => {
		const s = server.st(params.sid!);
		const mergeIds = [...new Set<string>(body.mergeIds)].filter((id) => id !== body.keepId);
		if (!mergeIds.length) throw new MockError(400, 'invalid', 'Pick at least one other item to merge into the kept one');
		server.write(s);
		const find = (id: string) => {
			const it = s.items.find((x) => x.id === id);
			if (!it) throw new MockError(404, 'not_found', 'Item not found');
			return it;
		};
		const keepIt = find(body.keepId);
		const items = mergeIds.map(find);
		const sourceOf = (it: MockItem): MergeSource => {
			const d = server.detail(s, it);
			return {
				ref: server.ref(it),
				url: d.url,
				body: it.body,
				labels: it.labels.map((l) => l.name),
				assignees: it.assignees.map((a) => a.login),
				parentId: it.parentId,
				children: d.children,
				blockedBy: d.blockedBy,
				blocking: d.blocking,
				relates: d.relatedRefs
			};
		};
		const keep = sourceOf(keepIt);
		const others = items.map(sourceOf);
		const plan = planMerge(keep, others);
		const steps = mergeSteps(others.length);
		if (body.dryRun) return { plan, steps, next: 0 };
		const step: number = body.step ?? 0;
		if (step >= steps) throw new MockError(400, 'invalid', 'That merge step does not exist');
		const kind = stepKind(step, others.length);
		const comment = (iid: string, text: string) => r['POST /items/:iid/comments']!({ params: { iid }, query: {}, body: { sid: params.sid, body: text } });

		if (kind.kind === 'keep') {
			keepIt.body = mergedBody(keep, others);
			server.setLabels(s, keepIt, [...keep.labels, ...plan.labels]);
			server.setAssignees(keepIt, [...keep.assignees, ...plan.assignees].slice(0, 10));
			server.touch(s, keepIt);
			return { plan, steps, next: step + 1, item: server.toItem(s, keepIt) };
		}
		if (kind.kind === 'item') {
			const o = items[kind.index]!;
			const e = plan.items[kind.index]!;
			for (const ch of e.children) find(ch.id).parentId = keepIt.id;
			for (const x of e.blockedBy) {
				o.blockedBy = o.blockedBy.filter((id) => id !== x.id);
				if (!keepIt.blockedBy.includes(x.id)) keepIt.blockedBy.push(x.id);
			}
			for (const y of e.blocking) {
				const it = find(y.id);
				it.blockedBy = [...new Set(it.blockedBy.map((id) => (id === o.id ? keepIt.id : id)))];
			}
			for (const rel of e.rels) {
				const it = s.items.find((x) => x.id === rel.id);
				if (it) it.body = retargetRels(it.body, o.id, keep.ref);
			}
			o.body = withoutRels(o.body);
			for (const rel of e.relates) if (!keepIt.related.includes(rel.id)) keepIt.related.push(rel.id);
			comment(o.id, duplicateComment(keep.ref, keep.url));
			if (o.state === 'OPEN') {
				const done = s.statuses.find((x) => x.category === 'done');
				// Like the Worker's close: a done status, without the transition rules (a close is not a board move).
				if (done) o.statusId = done.id;
				o.state = 'CLOSED';
				o.stateReason = 'DUPLICATE';
			}
			if (!o.related.includes(keepIt.id)) o.related.push(keepIt.id);
			server.touch(s, o);
			server.touch(s, keepIt);
			return { plan, steps, next: step + 1 };
		}
		comment(keepIt.id, summaryComment(plan.items.map((x) => ({ key: x.item.key, url: x.url, title: x.item.title }))));
		server.touch(s, keepIt);
		return { plan, steps, next: null, item: server.toItem(s, keepIt) };
	};
}
