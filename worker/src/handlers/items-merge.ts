import type { ItemRef } from '@boardapp/shared/domain';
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
} from '@boardapp/shared/merge';
import { itemsHint } from '../ctx';
import { forbidden, invalid } from '../errors';
import { GitHubError } from '../github';
import { DOCS } from '../gql-docs';
import { addClose, addFieldWrite, MutationBuilder } from '../gql';
import { implement } from '../routes';
import {
	categoryOf,
	fetchItem,
	loadSpace,
	permissionOf,
	projectItemOf,
	requireIssue,
	requireProjectItem,
	statuses,
	toItem,
	toRef,
	type GhIssue,
	type SpaceCtx
} from '../space';

/**
 * Bulk merge (live recon row 110). One request runs one step (shared/src/merge.ts): 0 updates the kept item,
 * 1..n move one merged item's sub-items and links to it and close it as a duplicate, the last step comments
 * on the kept item. Each step reads the space and the items again (2 to 3 requests) and sends its changes as
 * aliased mutations, at most MUTATIONS_PER_REQUEST per request, so even an item with 100 sub-items and 100
 * dependencies stays far under the 50-subrequest limit.
 */

/** Aliased mutations per GraphQL request. */
export const MUTATIONS_PER_REQUEST = 40;

type Ref = Parameters<typeof toRef>[2];
interface MergeNode {
	id: string;
	body: string;
	url: string;
	parent: { id: string } | null;
	subIssues: { nodes: Ref[] } | null;
	blockedBy: { nodes: Ref[] } | null;
	blocking: { nodes: Ref[] } | null;
	timelineItems: { nodes: { __typename: string; source?: (Ref & { __typename: string }) | null }[] } | null;
}

/* ---- mutation helpers (graphql-schema.test.ts validates samples of each) ---- */

export function addBodyUpdate(mb: MutationBuilder, alias: string, issueId: string, body: string): void {
	mb.add(alias, `updateIssue(input: { id: ${mb.v('ID!', issueId)}, body: ${mb.v('String!', body)} }) { clientMutationId }`);
}
/** Make `childId` a sub-issue of `parentId`, taking it from its current parent. */
export function addMoveChild(mb: MutationBuilder, alias: string, parentId: string, childId: string): void {
	mb.add(alias, `addSubIssue(input: { issueId: ${mb.v('ID!', parentId)}, subIssueId: ${mb.v('ID!', childId)}, replaceParent: true }) { clientMutationId }`);
}
export function addBlocked(mb: MutationBuilder, alias: string, op: 'addBlockedBy' | 'removeBlockedBy', issueId: string, blockingId: string): void {
	mb.add(alias, `${op}(input: { issueId: ${mb.v('ID!', issueId)}, blockingIssueId: ${mb.v('ID!', blockingId)} }) { clientMutationId }`);
}
export function addRelates(mb: MutationBuilder, alias: string, issueId: string, otherId: string): void {
	mb.add(alias, `addRelatesTo(input: { issueId: ${mb.v('ID!', issueId)}, relatedIssueId: ${mb.v('ID!', otherId)} }) { clientMutationId }`);
}
export function addCommentTo(mb: MutationBuilder, alias: string, subjectId: string, body: string): void {
	mb.add(alias, `addComment(input: { subjectId: ${mb.v('ID!', subjectId)}, body: ${mb.v('String!', body)} }) { clientMutationId }`);
}

type Change = (mb: MutationBuilder, alias: string) => void;

/** Send changes in requests of MUTATIONS_PER_REQUEST aliases; returns the error messages GitHub gave. */
async function send(s: SpaceCtx, name: string, changes: Change[]): Promise<string[]> {
	const failed: string[] = [];
	for (let i = 0; i < changes.length; i += MUTATIONS_PER_REQUEST) {
		const mb = new MutationBuilder();
		changes.slice(i, i + MUTATIONS_PER_REQUEST).forEach((ch, j) => ch(mb, `m${j}`));
		const d = await s.github.graphql<{ __errors?: { message: string }[] }>(mb.build(name), mb.vars, { allowPartial: true });
		for (const e of d.__errors ?? []) failed.push(e.message);
	}
	return failed;
}

function source(s: SpaceCtx, issue: GhIssue, n: MergeNode | undefined): MergeSource {
	const ref = (r: Ref): ItemRef => toRef(s.config, s.keyRepos, r);
	return {
		ref: ref(issue),
		url: n?.url ?? '',
		body: n?.body ?? '',
		labels: issue.labels.nodes.map((l) => l.name),
		assignees: issue.assignees.nodes.map((a) => a.login),
		parentId: n?.parent?.id ?? issue.parent?.id ?? null,
		children: (n?.subIssues?.nodes ?? []).map(ref),
		blockedBy: (n?.blockedBy?.nodes ?? []).map(ref),
		blocking: (n?.blocking?.nodes ?? []).map(ref),
		relates: (n?.timelineItems?.nodes ?? []).filter((t) => t.__typename === 'CrossReferencedEvent' && t.source?.__typename === 'Issue').map((t) => ref(t.source!))
	};
}

implement('POST /spaces/:sid/merge', async (c, { params, body, session }) => {
	const mergeIds = [...new Set(body.mergeIds)].filter((id) => id !== body.keepId);
	if (!mergeIds.length) throw invalid('Pick at least one other item to merge into the kept one');
	const all = [body.keepId, ...mergeIds];
	const s = await loadSpace(c, session, params.sid, all);
	if (permissionOf(s.project, session) === 'read') throw forbidden('You need write access to this space to merge items');
	const issues = all.map((id) => requireIssue(s, id));
	for (const i of issues) requireProjectItem(s, i);
	const read = await s.github.graphql<{ nodes: (MergeNode | null)[] }>(DOCS.MergeRead, { ids: all }, { allowPartial: true });
	const byId = new Map((read.nodes ?? []).filter((n): n is MergeNode => !!n?.id).map((n) => [n.id, n]));
	const [keep, ...others] = issues.map((i) => source(s, i, byId.get(i.id)));
	const plan = planMerge(keep!, others);
	const steps = mergeSteps(others.length);
	if (body.dryRun) return { plan, steps, next: 0 };

	const step = body.step ?? 0;
	if (step >= steps) throw invalid('That merge step does not exist');
	const kind = stepKind(step, others.length);
	const keepIssue = issues[0]!;
	let failed: string[] = [];
	const touched = [keepIssue.id];

	if (kind.kind === 'keep') {
		const next = mergedBody(keep!, others);
		if (next !== keep!.body) failed = await send(s, 'MergeKeep', [(mb, a) => addBodyUpdate(mb, a, keepIssue.id, next)]);
		const base = `/repos/${keepIssue.repository.nameWithOwner}/issues/${keepIssue.number}`;
		// REST adds labels by name (GitHub creates a label the kept item's repository does not have yet).
		if (plan.labels.length) await s.github.rest('POST', `${base}/labels`, { labels: plan.labels }).catch((e) => failed.push(msg(e)));
		// GitHub allows 10 assignees per issue.
		const room = Math.max(0, 10 - keep!.assignees.length);
		if (plan.assignees.length && room) await s.github.rest('POST', `${base}/assignees`, { assignees: plan.assignees.slice(0, room) }).catch((e) => failed.push(msg(e)));
	} else if (kind.kind === 'item') {
		const o = others[kind.index]!;
		const e = plan.items[kind.index]!;
		const issue = issues[kind.index + 1]!;
		touched.push(o.ref.id);
		const keepId = keepIssue.id;
		const changes: Change[] = [];
		for (const ch of e.children) changes.push((mb, a) => addMoveChild(mb, a, keepId, ch.id));
		const keepBlockedBy = new Set(keep!.blockedBy.map((r) => r.id));
		const keepBlocking = new Set(keep!.blocking.map((r) => r.id));
		for (const x of e.blockedBy) {
			changes.push((mb, a) => addBlocked(mb, a, 'removeBlockedBy', o.ref.id, x.id));
			if (!keepBlockedBy.has(x.id)) changes.push((mb, a) => addBlocked(mb, a, 'addBlockedBy', keepId, x.id));
		}
		for (const y of e.blocking) {
			changes.push((mb, a) => addBlocked(mb, a, 'removeBlockedBy', y.id, o.ref.id));
			if (!keepBlocking.has(y.id)) changes.push((mb, a) => addBlocked(mb, a, 'addBlockedBy', y.id, keepId));
		}
		// Clones and causes: marker lines in both bodies. The kept item got them in step 0; here the other sides
		// point at the kept item and the merged item drops them.
		if (e.rels.length) {
			const ids = [...new Set(e.rels.map((r) => r.id))];
			const d = await s.github.graphql<{ nodes: ({ id: string; body: string } | null)[] }>(DOCS.MergeBodies, { ids }, { allowPartial: true });
			for (const n of d.nodes ?? []) {
				if (!n?.id) continue;
				const nb = retargetRels(n.body, o.ref.id, keep!.ref);
				if (nb !== n.body) changes.push((mb, a) => addBodyUpdate(mb, a, n.id, nb));
			}
			const own = withoutRels(o.body);
			if (own !== o.body) changes.push((mb, a) => addBodyUpdate(mb, a, o.ref.id, own));
		}
		// Last: the comment and the close (with a done status, as the close route does).
		changes.push((mb, a) => addCommentTo(mb, a, o.ref.id, duplicateComment(keep!.ref, keep!.url)));
		if (issue.state === 'OPEN') {
			changes.push((mb, a) => addClose(mb, a, o.ref.id, 'DUPLICATE', keepId));
			const pi = projectItemOf(s, issue);
			const cur = pi ? toItem(s.config, s.keyRepos, issue, pi).statusId : null;
			const done = statuses(s).find((x) => x.category === 'done');
			const wanted = categoryOf(s, cur) === 'done' ? cur : (done?.id ?? null);
			if (pi && wanted && wanted !== cur) changes.push((mb, a) => addFieldWrite(mb, a, s.config, s.project.id, pi.id, { field: 'status', value: wanted }));
		}
		failed = await send(s, 'MergeItem', changes);
		// Relates links on their own: older GitHub has no addRelatesTo, then the kept item mentions them instead.
		const haveRel = new Set(keep!.relates.map((r) => r.id));
		const rel = e.relates.filter((r) => !haveRel.has(r.id));
		if (rel.length) {
			try {
				failed.push(...(await send(s, 'MergeRelates', rel.map((r) => (mb, a) => addRelates(mb, a, keepId, r.id)))));
			} catch (err) {
				if (!(err instanceof GitHubError) || (err.status !== 502 && err.status !== 422)) throw err;
				const list = rel.map((r) => `- ${r.key}`).join('\n');
				failed.push(...(await send(s, 'MergeMentions', [(mb, a) => addCommentTo(mb, a, keepId, `Related (from ${o.ref.key}):\n${list}`)])));
			}
		}
		touched.push(...e.children.map((x) => x.id), ...e.blockedBy.map((x) => x.id), ...e.blocking.map((x) => x.id));
	} else {
		failed = await send(s, 'MergeSummary', [(mb, a) => addCommentTo(mb, a, keepIssue.id, summaryComment(plan.items.map((e) => ({ key: e.item.key, url: e.url, title: e.item.title }))))]);
	}

	itemsHint(c, s.row.id, session, [...new Set(touched)]);
	const item = step === 0 || kind.kind === 'summary' ? await fetchItem(s, keepIssue.id).catch(() => undefined) : undefined;
	return { plan, steps, next: step + 1 < steps ? step + 1 : null, ...(item ? { item } : {}), ...(failed.length ? { failed } : {}) };
});

function msg(e: unknown): string {
	return e instanceof GitHubError ? e.code : (e as Error).message;
}
