import type { RouteKey } from '@boardapp/shared/api';
import type { CustomField, Item, SpaceDetail } from '@boardapp/shared/domain';
import { randomToken, sha256Hex } from '../crypto';
import type { Env, Session } from '../env';
import type { GrantRow } from './grants';
import { pathParams, type ToolDef } from './tools';

/**
 * Approval for each exact deletion or removal.
 *
 * A destructive call without a valid approval changes nothing. It stores an approval request bound to the
 * connection, its person, the tool and a hash of the exact arguments, and answers with what would happen. The
 * request works once, for APPROVAL_TTL_MS. Who may say yes depends on the connection's setting:
 * - `browser` (default): only the signed-in person, on the page `/oauth/approve/<id>` (oauth.ts). The assistant
 *   cannot approve for them: the page needs their session cookie and a form token.
 * - `chat`: repeating the call with the request's id is enough. That ties the call to what was previewed, but the
 *   server cannot tell whether the person was asked.
 */
export const APPROVAL_TTL_MS = 10 * 60_000;
export type ApprovalMode = 'browser' | 'chat';

export interface ApprovalRow {
	id: string;
	grant_id: string;
	user_id: string;
	tool: string;
	args_hash: string;
	details: string;
	created_at: string;
	expires_at: string;
	approved_at: string | null;
	declined_at: string | null;
	used_at: string | null;
	last_step: number;
}

export interface Detail {
	label: string;
	value: string;
}

/** JSON with sorted keys: the same arguments give the same text whatever order they were sent in. */
export function canonical(v: unknown): string {
	if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
	if (v && typeof v === 'object') {
		const o = v as Record<string, unknown>;
		return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
	}
	return JSON.stringify(v ?? null);
}

/** One change the app makes in several calls: the body field that says where the next call goes on. */
const CONTINUES: Record<string, string> = { merge_items: 'step', set_statuses: 'cursor' };

/** What an approval is for: the tool and every argument, apart from the approval itself and the continue field. */
export async function argsHash(d: ToolDef, args: Record<string, unknown>): Promise<string> {
	const { approval: _a, ...rest } = args;
	const cont = CONTINUES[d.name];
	if (cont && rest.body && typeof rest.body === 'object') {
		const { [cont]: _c, ...body } = rest.body as Record<string, unknown>;
		rest.body = body;
	}
	return sha256Hex(`${d.name}\n${canonical(rest)}`);
}

/** The step this call uses: 0 for a single call; null when it goes on from an answer's cursor. */
function stepOf(d: ToolDef, args: Record<string, unknown>): number | null {
	const body = (args.body ?? {}) as Record<string, unknown>;
	if (d.name === 'merge_items') return typeof body.step === 'number' && Number.isInteger(body.step) && body.step >= 0 ? body.step : 0;
	return d.name === 'set_statuses' && typeof body.cursor === 'string' ? null : 0;
}

export type Approval = { ok: true } | { ok: false; code: string; message: string; pending?: ApprovalRow };

/**
 * Take the approval for this exact call, once. With `id`, that approval; without, in browser mode, one the person
 * already approved for the same call (a client that opened the page itself repeats the call unchanged).
 */
export async function takeApproval(env: Env, grant: GrantRow, d: ToolDef, args: Record<string, unknown>, now = Date.now()): Promise<Approval> {
	const at = new Date(now).toISOString();
	const hash = await argsHash(d, args);
	const step = stepOf(d, args);
	const browser = grant.approvals !== 'chat';
	let id = typeof args.approval === 'string' ? args.approval : null;
	if (!id && browser) {
		const r = await env.DB.prepare(
			`select id from mcp_approvals where grant_id = ?1 and tool = ?2 and args_hash = ?3 and approved_at is not null and declined_at is null and expires_at > ?4
			   and (?5 is null or last_step < ?5) order by created_at desc limit 1`
		)
			.bind(grant.id, d.name, hash, at, step)
			.first<{ id: string }>();
		id = r?.id ?? null;
	}
	if (!id) return { ok: false, code: 'none', message: '' };
	// One statement decides, so two calls at the same time cannot both use it.
	const used = await env.DB.prepare(
		`update mcp_approvals set used_at = coalesce(used_at, ?1), last_step = coalesce(?2, last_step + 1)
		  where id = ?3 and grant_id = ?4 and user_id = ?5 and tool = ?6 and args_hash = ?7 and expires_at > ?1 and declined_at is null
		    and (?8 = 0 or approved_at is not null) and (?2 is null or last_step < ?2)
		 returning id`
	)
		.bind(at, step, id, grant.id, grant.user_id, d.name, hash, browser ? 1 : 0)
		.first<{ id: string }>();
	if (used) return { ok: true };

	const row = await env.DB.prepare('select * from mcp_approvals where id = ?1 and grant_id = ?2 and user_id = ?3').bind(id, grant.id, grant.user_id).first<ApprovalRow>();
	const again = 'Nothing was changed. Call again without "approval" to ask for a new one.';
	if (!row) return { ok: false, code: 'approval_invalid', message: `That approval does not exist for this connection. ${again}` };
	if (row.tool !== d.name || row.args_hash !== hash) return { ok: false, code: 'approval_mismatch', message: `That approval is for a different change. ${again}` };
	if (row.declined_at) return { ok: false, code: 'approval_declined', message: 'The person declined this change. Nothing was changed. Do not ask again unless they bring it up.' };
	if (row.expires_at <= at) return { ok: false, code: 'approval_expired', message: `That approval has expired. ${again}` };
	if (row.used_at) return { ok: false, code: 'approval_used', message: `That approval was already used; each one works once. ${again}` };
	return { ok: false, code: 'approval_pending', message: 'The person has not approved this yet. Nothing was changed.', pending: row };
}

/** A waiting request for this exact call: the one already open, else a new one. */
export async function requestApproval(env: Env, grant: GrantRow, d: ToolDef, args: Record<string, unknown>, describe: () => Promise<Detail[]>, now = Date.now()): Promise<ApprovalRow> {
	const hash = await argsHash(d, args);
	const open = await env.DB.prepare(
		`select * from mcp_approvals where grant_id = ?1 and user_id = ?2 and tool = ?3 and args_hash = ?4 and approved_at is null and declined_at is null and used_at is null and expires_at > ?5
		  order by created_at desc limit 1`
	)
		.bind(grant.id, grant.user_id, d.name, hash, new Date(now + APPROVAL_TTL_MS / 2).toISOString())
		.first<ApprovalRow>();
	if (open) return open;
	const details = await describe();
	const row = await env.DB.prepare(
		'insert into mcp_approvals (id, grant_id, user_id, tool, args_hash, details, created_at, expires_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) returning *'
	)
		.bind(randomToken(24), grant.id, grant.user_id, d.name, hash, JSON.stringify(details), new Date(now).toISOString(), new Date(now + APPROVAL_TTL_MS).toISOString())
		.first<ApprovalRow>();
	return row!;
}

export const approvalUrl = (env: Env, id: string) => `${env.APP_URL.replace(/\/$/, '')}/oauth/approve/${id}`;

export function parseDetails(json: string): Detail[] {
	try {
		return JSON.parse(json) as Detail[];
	} catch {
		return [];
	}
}

/* ---------------- what would happen, in words ---------------- */

/** The person's own read of a route, or null (gone, no access, GitHub down). */
export type Read = (key: RouteKey, params: Record<string, string>, query?: Record<string, string>) => Promise<unknown>;

const MAX_VALUE = 1500;
const MAX_DETAILS = 40;

/** One line of plain text: no control, zero-width or direction-changing characters that could disguise a name. */
export function plain(s: string, max = MAX_VALUE): string {
	const t = s.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/[\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').trim();
	return t.length > max ? `${t.slice(0, max)}... (${t.length - max} more characters)` : t;
}

/** Tools whose target is found by id in a list the person can read: route, list field, id argument, name field. */
const LISTED: Record<string, { label: string; route: RouteKey; list: string; id: string; name: string[]; query?: 'sid' }> = {
	delete_comment: { label: 'Comment', route: 'GET /items/:iid/comments', list: 'items', id: 'cid', name: ['body'] },
	delete_work_log: { label: 'Work log entry', route: 'GET /items/:iid/worklog', list: 'entries', id: 'cid', name: ['note'], query: 'sid' },
	delete_attachment: { label: 'Attachment', route: 'GET /items/:iid/attachments', list: 'attachments', id: 'id', name: ['name'] },
	delete_dashboard: { label: 'Dashboard', route: 'GET /spaces/:sid/dashboards', list: 'dashboards', id: 'did', name: ['name'] },
	delete_saved_filter: { label: 'Filter', route: 'GET /filters', list: 'filters', id: 'body.id', name: ['name'] },
	unsubscribe_filter: { label: 'Filter email', route: 'GET /me/filter-subscriptions', list: 'subscriptions', id: 'id', name: ['filterName'] },
	delete_space_template: { label: 'Template', route: 'GET /me/space-templates', list: 'templates', id: 'id', name: ['name'] },
	delete_automation_rule: { label: 'Rule', route: 'GET /spaces/:sid/automation-rules', list: 'rules', id: 'ruleId', name: ['name'] }
};

/**
 * The exact change, as lines for the person: the space, the items by key and title, the thing removed by name, and
 * every other argument. An id that cannot be looked up is shown as it is, never hidden.
 */
export async function describeCall(d: ToolDef, args: Record<string, unknown>, itemIds: string[], read: Read): Promise<Detail[]> {
	const out: Detail[] = [];
	const names = new Map<string, string>();
	const body = (args.body && typeof args.body === 'object' ? args.body : {}) as Record<string, unknown>;
	const sid = typeof args.sid === 'string' ? args.sid : undefined;
	const [space, items] = await Promise.all([
		sid ? (read('GET /spaces/:sid', { sid }) as Promise<SpaceDetail | null>) : null,
		sid && itemIds.length ? (read('GET /spaces/:sid/items', { sid }, { ids: itemIds.slice(0, 50).join(',') }) as Promise<{ items: Item[] } | null>) : null
	]);
	if (space) {
		names.set(space.id, `${space.name} (${space.key})`);
		for (const x of space.statuses) names.set(x.id, x.name);
		for (const x of space.priorities) names.set(x.id, x.name);
		for (const x of space.sprints) names.set(x.id, x.title);
		for (const x of space.repos) names.set(x.id, x.fullName);
		if (args.fid !== undefined) {
			const f = (await read('GET /spaces/:sid/custom-fields', { sid: sid! })) as { fields: CustomField[] } | null;
			for (const x of f?.fields ?? []) {
				names.set(x.id, x.name);
				if (x.id === args.fid) for (const o of x.options ?? []) names.set(o.id, o.name);
			}
		}
	}
	for (const i of items?.items ?? []) names.set(i.id, `${i.key} ${i.title}`);
	const named = (id: string) => plain(names.has(id) ? names.get(id)! : id);

	if (sid) out.push({ label: 'Space', value: named(sid) });
	const listed = LISTED[d.name];
	const params = new Set(pathParams(d.route));
	const ARG_LABEL: Record<string, string> = { iid: 'Item', spid: 'Sprint', fid: 'Field', cid: d.name === 'remove_child' ? 'Sub-task' : 'Entry', id: 'Id', did: 'Dashboard', ruleId: 'Rule', owner: 'Owner', repo: 'Repository' };
	const target = listed ? (listed.id === 'body.id' ? body.id : args[listed.id]) : undefined;
	for (const [k, v] of Object.entries(args)) {
		if (k === 'sid' || k === 'body' || k === 'approval' || k === 'query' || v === undefined || (listed && k === listed.id)) continue;
		out.push({ label: ARG_LABEL[k] ?? k, value: named(String(v)) });
	}
	if (listed && typeof target === 'string') {
		const missing = [...pathParams(listed.route)].some((p) => typeof args[p] !== 'string');
		const at = Object.fromEntries(pathParams(listed.route).map((p) => [p, String(args[p])]));
		let hit: Record<string, unknown> | undefined;
		let cursor: string | null = null;
		// Comments come in pages: look through the first few.
		for (let page = 0; !missing && !hit && page < 5; page++) {
			const query: Record<string, string> = { ...(listed.query && sid ? { sid } : {}), ...(cursor ? { cursor } : {}) };
			const res = (await read(listed.route, at, query)) as Record<string, unknown> | null;
			const list = res?.[listed.list];
			if (Array.isArray(list)) hit = (list as Record<string, unknown>[]).find((x) => x.id === target);
			cursor = typeof res?.cursor === 'string' ? res.cursor : null;
			if (!cursor) break;
		}
		const text = hit && listed.name.map((n) => hit[n]).find((x) => typeof x === 'string' && x);
		const by = hit && typeof (hit.author as { login?: unknown } | null)?.login === 'string' ? ` (by ${(hit.author as { login: string }).login})` : '';
		out.push({ label: listed.label, value: text ? `${plain(String(text), 300)}${by}` : `${plain(target)} (no text found for this id)` });
	}
	// Replaced lists: say what goes, which the arguments alone do not show.
	const gone = (have: { id: string }[], keep: unknown, key?: string) => {
		const ids = new Set((Array.isArray(keep) ? keep : []).map((x) => (key ? (x as Record<string, unknown> | null)?.[key] : x)));
		return have.filter((x) => !ids.has(x.id)).map((x) => named(x.id));
	};
	if (space && d.name === 'set_statuses') out.push({ label: 'Statuses removed', value: gone(space.statuses, body.options, 'id').join(', ') || 'none' });
	if (space && d.name === 'set_space_repos') out.push({ label: 'Repositories removed from the space', value: gone(space.repos, body.repoIds).join(', ') || 'none' });

	const text = (v: unknown): string => {
		if (typeof v === 'string') return names.get(v) ?? v;
		if (Array.isArray(v)) return v.map(text).join(', ');
		if (v && typeof v === 'object') return `{ ${Object.entries(v).map(([k, x]) => `${names.get(k) ?? k}: ${text(x)}`).join(', ')} }`;
		return String(v);
	};
	const rest = Object.entries(body).filter(([k]) => !(k === 'sid' && !params.has('sid') && body.sid === sid) && !(listed?.id === 'body.id' && k === 'id'));
	// A list gets a line per entry, so a bulk change shows every item it touches.
	for (const [k, v] of rest) out.push({ label: k, value: Array.isArray(v) ? v.map((x) => plain(text(x), 500)).join('\n') || 'none' : plain(text(v)) });
	if (out.length <= MAX_DETAILS) return out;
	return [...out.slice(0, MAX_DETAILS), { label: 'More', value: `${out.length - MAX_DETAILS} more fields are not shown` }];
}
