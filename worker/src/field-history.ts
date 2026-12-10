// History of Project field changes (D1 `field_changes`, migration 0015). GitHub's issue timeline has status changes
// but not priority, story points, sprint, due date, start date, estimate or custom field changes, so the app records
// the ones it makes itself (app and MCP go through the same routes) and merges them into the item's History.
import type { CustomField, Item, ItemHistoryEvent } from '@boardapp/shared/domain';
import type { FieldWrite } from '@boardapp/shared/api';
import type { Env, Session } from './env';
import { priorities, sprints, type SpaceCtx } from './space';

export interface FieldChange {
	field: string;
	from: string | null;
	to: string | null;
}

/** Most rows read with one item (the newest). */
export const FIELD_HISTORY_LIMIT = 200;

const LABEL: Record<Exclude<FieldWrite['field'], 'status'>, string> = { priority: 'Priority', sprint: 'Sprint', points: 'Story points', due: 'Due date' };

/** A board field value as people read it: the priority or sprint name (the id when it is gone), the number or date. */
export function boardValueText(s: Pick<SpaceCtx, 'project' | 'config'>, field: FieldWrite['field'], value: string | number | null): string | null {
	if (value === null || value === '') return null;
	if (field === 'priority') return priorities(s).find((p) => p.id === value)?.name ?? String(value);
	if (field === 'sprint') return sprints(s).find((p) => p.id === value)?.title ?? String(value);
	return String(value);
}

/**
 * The History change of one board field write, or null when nothing changed. Status is left out: GitHub's timeline
 * records it (ProjectV2ItemStatusChangedEvent).
 */
export function boardFieldChange(s: Pick<SpaceCtx, 'project' | 'config'>, before: Pick<Item, 'priorityId' | 'sprintId' | 'points' | 'dueDate'>, w: FieldWrite): FieldChange | null {
	if (w.field === 'status') return null;
	const old = w.field === 'priority' ? before.priorityId : w.field === 'sprint' ? before.sprintId : w.field === 'points' ? before.points : before.dueDate;
	const from = boardValueText(s, w.field, old);
	const to = boardValueText(s, w.field, w.value);
	return from === to ? null : { field: LABEL[w.field], from, to };
}

/** A custom field value as people read it: option or iteration name, text, number or date. */
export function customValueText(f: CustomField, value: string | number | null | undefined): string | null {
	if (value === null || value === undefined || value === '') return null;
	if (f.dataType === 'SINGLE_SELECT') return f.options?.find((o) => o.id === value)?.name ?? String(value);
	if (f.dataType === 'ITERATION') return f.iterations?.find((o) => o.id === value)?.title ?? String(value);
	return String(value);
}

export function customFieldChange(f: CustomField, from: string | number | null | undefined, to: string | number | null | undefined): FieldChange | null {
	const a = customValueText(f, from);
	const b = customValueText(f, to);
	return a === b ? null : { field: f.name, from: a, to: b };
}

const cut = (v: string | null, n: number) => (v === null ? null : v.length > n ? v.slice(0, n - 1) + '…' : v);

/** Store changes of one item made by `session`'s person. */
export function recordFieldChanges(env: Pick<Env, 'DB'>, sid: string, issueId: string, session: Pick<Session, 'user'>, changes: (FieldChange | null)[]): Promise<void> {
	return recordChanges(
		env,
		sid,
		session,
		changes.filter((x): x is FieldChange => !!x).map((change) => ({ issueId, change }))
	);
}

/**
 * Store changes (of one or more items) in one D1 batch. Best effort: the write to GitHub already happened, so a
 * History failure must not fail the request.
 */
export async function recordChanges(env: Pick<Env, 'DB'>, sid: string, session: Pick<Session, 'user'>, rows: { issueId: string; change: FieldChange }[]): Promise<void> {
	if (!rows.length) return;
	const at = new Date().toISOString();
	try {
		await env.DB.batch(
			rows.map(({ issueId, change: ch }) =>
				env.DB.prepare('insert into field_changes (space_id, issue_node_id, field, old_value, new_value, actor_login, actor_avatar, at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)').bind(
					sid,
					issueId,
					cut(ch.field, 100),
					cut(ch.from, 300),
					cut(ch.to, 300),
					session.user.login,
					session.user.avatarUrl ?? null,
					at
				)
			)
		);
	} catch (e) {
		console.error('field history', e instanceof Error ? e.name : 'error');
	}
}

/** The recorded changes of an item, oldest first, as History events. */
export async function readFieldChanges(env: Pick<Env, 'DB'>, sid: string, issueId: string): Promise<ItemHistoryEvent[]> {
	try {
		const rows = await env.DB.prepare(
			'select field, old_value, new_value, actor_login, actor_avatar, at from field_changes where space_id = ?1 and issue_node_id = ?2 order by at desc, id desc limit ?3'
		)
			.bind(sid, issueId, FIELD_HISTORY_LIMIT)
			.all<{ field: string; old_value: string | null; new_value: string | null; actor_login: string; actor_avatar: string | null; at: string }>();
		return (rows.results ?? []).reverse().map((r) => ({ kind: 'field' as const, at: r.at, actor: { login: r.actor_login, avatarUrl: r.actor_avatar }, from: r.old_value, to: r.new_value, field: r.field }));
	} catch {
		return [];
	}
}
