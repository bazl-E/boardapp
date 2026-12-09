import type { BatchOp, FieldWrite } from '@boardapp/shared/api';
import { itemKey } from '@boardapp/shared/keys';
import type { Context } from 'hono';
import type { AppEnv, Session } from './env';
import { DOCS } from './gql-docs';
import { GitHub } from './github';
import { assigneeEvents, commentEvents, createdEvent, fieldEvent, mentionEvent, newMentions, notifyLater, sprintEvent, type ItemFacts, type NotifyEvent } from './notify';
import { priorities, sprints, statuses, toKeyRepos, type RepoRow, type SpaceCtx, type SpaceRow } from './space';

/**
 * Glue between the route handlers and notify.ts. Every hook runs after the response
 * (waitUntil), reads the item once more (author and current assignees) and never fails the request.
 */

interface NotifyIssue {
	id: string;
	number: number;
	title: string;
	author: { login: string } | null;
	assignees: { nodes: { login: string }[] };
	repository: { id: string };
}

type SpaceLike = { row: SpaceRow; repos: RepoRow[] };

async function facts(session: Session, s: SpaceLike, iid: string): Promise<(ItemFacts & { title: string }) | null> {
	const d = await new GitHub(session.token).graphql<{ node: NotifyIssue | null }>(DOCS.NotifyIssue, { id: iid });
	const n = d.node;
	if (!n?.id) return null;
	return {
		spaceId: s.row.id,
		spaceKey: s.row.key,
		issueId: n.id,
		key: itemKey(s.row.key, toKeyRepos(s.repos), n.repository.id, n.number),
		number: n.number,
		title: n.title,
		assignees: n.assignees.nodes.map((a) => a.login),
		author: n.author?.login ?? null
	};
}

/** Run `build` with the item's facts and send whatever events it returns. */
export function notifyItem(c: Context<AppEnv>, session: Session, s: SpaceLike, iid: string, build: (f: ItemFacts & { title: string }) => (NotifyEvent | null)[]): void {
	notifyLater(c, async () => {
		const f = await facts(session, s, iid);
		return f ? build(f) : [];
	});
}

/** Display name of a field write's new value. */
export function fieldLabel(s: SpaceCtx, w: FieldWrite): string | null {
	if (w.value === null) return null;
	if (w.field === 'status') return statuses(s).find((o) => o.id === w.value)?.name ?? null;
	if (w.field === 'priority') return priorities(s).find((o) => o.id === w.value)?.name ?? null;
	if (w.field === 'sprint') return sprints(s).find((o) => o.id === w.value)?.title ?? null;
	return null;
}

export function notifyField(c: Context<AppEnv>, s: SpaceCtx, iid: string, w: FieldWrite): void {
	if (w.field !== 'status' && w.field !== 'priority' && w.field !== 'sprint') return;
	const label = fieldLabel(s, w);
	notifyItem(c, s.session, s, iid, (f) => [fieldEvent(f, s.session.user.login, w.field, label)]);
}

export function notifyAssignees(c: Context<AppEnv>, session: Session, s: SpaceLike, iid: string, before: string[], after: string[]): void {
	const b = before.map((x) => x.toLowerCase()).sort().join(',');
	const a = after.map((x) => x.toLowerCase()).sort().join(',');
	if (a === b) return;
	notifyItem(c, session, s, iid, (f) => assigneeEvents(f, session.user.login, before, after, f.title));
}

export function notifyDescription(c: Context<AppEnv>, session: Session, s: SpaceLike, iid: string, prevBody: string | null, nextBody: string | null): void {
	const m = newMentions(prevBody, nextBody);
	if (m.length) notifyItem(c, session, s, iid, (f) => [mentionEvent(f, session.user.login, m, 'description')]);
}

export function notifyComment(c: Context<AppEnv>, session: Session, s: SpaceLike, iid: string, body: string): void {
	notifyItem(c, session, s, iid, (f) => commentEvents(f, session.user.login, body));
}

/** A new item: its assignees hear "assigned", people the description names hear "mentioned", watchers of the parent hear "created". */
export function notifyCreated(c: Context<AppEnv>, session: Session, s: SpaceLike, iid: string, assignees: string[], body: string, parentId?: string | null): void {
	const actor = session.user.login;
	notifyItem(c, session, s, iid, (f) => {
		const out: (NotifyEvent | null)[] = [...assigneeEvents(f, actor, [], assignees, f.title).filter((e) => e.kind === 'assigned')];
		out.push(mentionEvent(f, actor, newMentions('', body), 'description'));
		if (parentId) out.push({ kind: 'created', spaceId: f.spaceId, spaceKey: f.spaceKey, issueId: parentId, issueKey: f.key, number: f.number, actor, summary: `added ${f.key} under an item you watch`, includeWatchers: true, applyRules: false });
		// The new item itself: nobody by default, the space's "created" rule decides (notify.ts).
		out.push({ ...createdEvent(f, actor) });
		return out;
	});
}

export function notifySprint(c: Context<AppEnv>, s: SpaceLike, actor: string, sprintId: string, title: string, kind: 'sprint_started' | 'sprint_completed', people: () => Promise<string[]> | string[]): void {
	notifyLater(c, async () => [sprintEvent(s.row.id, s.row.key, sprintId, title, actor, kind, await people())]);
}

/**
 * Bulk edits: built from the issues the batch already loaded (no extra GitHub reads, so a
 * 10-op batch stays inside the 50-subrequest budget). The author is not known here, so only
 * assignees, watchers and the people named in the op hear about it.
 */
export function notifyBatch(c: Context<AppEnv>, s: SpaceCtx, ops: BatchOp[]): void {
	const actor = s.session.user.login;
	const events: (NotifyEvent | null)[] = [];
	for (const op of ops) {
		const issue = s.issues[op.itemId];
		if (!issue) continue;
		const f: ItemFacts = {
			spaceId: s.row.id,
			spaceKey: s.row.key,
			issueId: issue.id,
			key: itemKey(s.row.key, s.keyRepos, issue.repository.id, issue.number),
			number: issue.number,
			assignees: issue.assignees.nodes.map((a) => a.login),
			author: null
		};
		if (op.op === 'field') events.push(fieldEvent(f, actor, op.write.field, fieldLabel(s, op.write)));
		else if (op.op === 'assignees') {
			const before = f.assignees;
			const removed = new Set(op.remove.map((x) => x.toLowerCase()));
			const after = [...before.filter((x) => !removed.has(x.toLowerCase())), ...op.add];
			events.push(...assigneeEvents(f, actor, before, after, issue.title));
		}
	}
	if (events.some(Boolean)) notifyLater(c, events);
}
