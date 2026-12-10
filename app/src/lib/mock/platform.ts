// Mock routes for the PLATFORM round 4 features: email settings and the dev mail catcher, filter email
// subscriptions. State lives in sessionStorage of its own (the core mock snapshot does not know these fields).
import type { DevMailMessage, EmailSettings, FilterSubscription } from '@boardapp/shared/email';
import { applyTemplate, BUILT_IN_TEMPLATES, MAX_TEMPLATES, templateFromSpace, type SpaceTemplate } from '@boardapp/shared/templates';
import type { OrgWorkType } from '@boardapp/shared/orgTypes';
import { dryRun, type AutomationRule } from '@boardapp/shared/automationRules';
import type { Item, SpaceDetail } from '@boardapp/shared/domain';
import { MockError, type MockServer } from './mockServer';
import { ME } from './seed';

type R = Record<string, (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown>;

const KEY = 'boardapp-mock-platform';

export interface PlatformState {
	email: Omit<EmailSettings, 'available' | 'provider' | 'reason'>;
	mail: DevMailMessage[];
	subs: FilterSubscription[];
	/** Rest of the round 4 state (templates, rules) is added by later installers through `extra`. */
	extra: Record<string, unknown>;
}

const fresh = (): PlatformState => ({
	email: { address: null, verified: false, enabled: true, events: ['assigned', 'mentioned', 'status_changed'], digest: false, digestHour: 8, timeZone: 'UTC' },
	mail: [],
	subs: [],
	extra: {}
});

export function loadPlatform(): PlatformState {
	try {
		const s = sessionStorage.getItem(KEY);
		if (s) return { ...fresh(), ...(JSON.parse(s) as PlatformState) };
	} catch {
		/* storage blocked */
	}
	return fresh();
}

export function savePlatform(st: PlatformState): void {
	try {
		sessionStorage.setItem(KEY, JSON.stringify(st));
	} catch {
		/* storage full or blocked */
	}
}

let seq = 0;
const id = (p: string) => `${p}_${Date.now().toString(36)}${seq++}`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The mock's "log provider": every message lands in the dev mail list. */
function logMail(st: PlatformState, to: string, kind: string, subject: string, text: string, link?: { href: string; label: string }) {
	const html = `<!doctype html><html><body><h1>${esc(subject)}</h1><p>${esc(text)}</p>${link ? `<p><a href="${esc(link.href)}">${esc(link.label)}</a></p>` : ''}</body></html>`;
	st.mail.unshift({ id: id('mail'), to, kind, subject, text: link ? `${text}\n\n${link.label}: ${link.href}` : text, html, createdAt: new Date().toISOString() });
}

export function installPlatformMock(server: MockServer): void {
	const r = server.routes as R;
	const st = loadPlatform();
	const save = () => savePlatform(st);
	const settings = (): EmailSettings => ({ available: true, provider: 'log', reason: null, ...structuredClone(st.email) });

	r['GET /me/email'] = () => settings();
	r['PUT /me/email'] = ({ body }) => {
		const next = body.address === undefined ? st.email.address : body.address || null;
		const changed = (next ?? '').toLowerCase() !== (st.email.address ?? '').toLowerCase();
		st.email = { ...st.email, enabled: body.enabled, events: body.events, digest: body.digest, digestHour: body.digestHour, timeZone: body.timeZone, address: next };
		if (changed) {
			st.email.verified = false;
			if (next)
				logMail(st, next, 'confirm', 'Confirm your email for boardapp', `Someone signed in to boardapp asked to send notifications to ${next}. If that was you, confirm below.`, {
					href: `/email/confirm?token=mock.${encodeURIComponent(next)}`,
					label: 'Confirm my email'
				});
		}
		save();
		return settings();
	};
	r['POST /me/email/confirm-again'] = () => {
		if (!st.email.address) throw new MockError(400, 'invalid', 'Add an email address first');
		logMail(st, st.email.address, 'confirm', 'Confirm your email for boardapp', 'Confirm below.', { href: `/email/confirm?token=mock.${encodeURIComponent(st.email.address)}`, label: 'Confirm my email' });
		save();
		return { ok: true };
	};
	r['POST /email/confirm'] = ({ body }) => {
		const m = /^mock\.(.+)$/.exec(body.token);
		const addr = m ? decodeURIComponent(m[1]!) : null;
		if (!addr || addr.toLowerCase() !== (st.email.address ?? '').toLowerCase()) throw new MockError(400, 'invalid', 'This confirmation link is not valid or has expired');
		st.email.verified = true;
		save();
		return { ok: true, address: addr };
	};
	r['POST /email/unsubscribe'] = ({ query, body }) => {
		const token: string = query.token ?? body?.token ?? '';
		const m = /^mock-unsub\.(all|digest|sub:[\w-]+)$/.exec(token);
		if (!m) throw new MockError(400, 'invalid', 'This unsubscribe link is not valid or has expired');
		const scope = m[1]!;
		if (scope === 'all') st.email.enabled = false;
		else if (scope === 'digest') st.email.digest = false;
		else st.subs = st.subs.filter((s) => s.id !== scope.slice(4));
		save();
		return { ok: true, scope };
	};
	r['GET /dev/mail'] = () => ({ messages: structuredClone(st.mail) });
	r['DELETE /dev/mail'] = () => {
		st.mail = [];
		save();
		return null;
	};

	// Filter email subscriptions. "Send now" for the e2e is window.__mock.platformSendDue().
	r['GET /me/filter-subscriptions'] = () => ({
		subscriptions: st.subs
			.filter((s) => server.filters.some((f) => f.id === s.filterId))
			.map((s) => ({ ...s, filterName: server.filters.find((f) => f.id === s.filterId)!.name }))
	});
	r['POST /me/filter-subscriptions'] = ({ body }) => {
		const f = server.filters.find((x) => x.id === body.filterId);
		if (!f) throw new MockError(404, 'not_found', 'Filter not found');
		if (f.query.trim().startsWith('?')) throw new MockError(400, 'invalid', 'This filter is a saved board view. Only search filters can be emailed.');
		if (body.frequency === 'weekly' && (body.weekday === null || body.weekday === undefined)) throw new MockError(400, 'invalid', 'Pick a day of the week');
		if (st.subs.length >= 10) throw new MockError(409, 'conflict', 'You can have 10 filter subscriptions at most');
		const sub: FilterSubscription = {
			id: id('fs'),
			filterId: f.id,
			filterName: f.name,
			frequency: body.frequency,
			hour: body.hour,
			weekday: body.frequency === 'weekly' ? body.weekday : null,
			timeZone: body.timeZone,
			lastSentAt: null
		};
		st.subs.push(sub);
		save();
		return structuredClone(sub);
	};
	r['DELETE /me/filter-subscriptions/:id'] = ({ params }) => {
		st.subs = st.subs.filter((s) => s.id !== params.id);
		save();
		return null;
	};

	// Per-space notification rules (space settings). Admins only, like the Worker.
	type Rules = { rules: Record<string, unknown>; admins: string[]; githubChanges?: boolean; updatedBy: string | null; updatedAt: string | null };
	const rulesOf = (sid: string): Rules => {
		server.st(sid);
		const all = ((st.extra.rules as Record<string, Rules> | undefined) ??= {});
		return (all[sid] ??= { rules: {}, admins: [], githubChanges: true, updatedBy: null, updatedAt: null });
	};
	server.githubSpaceOn = (sid) => (((st.extra.rules as Record<string, Rules> | undefined) ?? {})[sid]?.githubChanges ?? true) !== false;
	r['GET /spaces/:sid/notification-rules'] = ({ params }) => structuredClone(rulesOf(params.sid!));
	r['PUT /spaces/:sid/notification-rules'] = ({ params, body }) => {
		if (server.st(params.sid!).permission !== 'admin') throw new MockError(403, 'forbidden', 'Only space admins can change notification rules');
		const cur = rulesOf(params.sid!);
		const rules = body.rules
			? Object.fromEntries(Object.entries(body.rules as Record<string, { users: string[] }>).map(([k, v]) => [k, { ...v, users: [...new Set(v.users.map((u) => u.toLowerCase()))] }]))
			: cur.rules;
		const githubChanges = typeof body.githubChanges === 'boolean' ? body.githubChanges : (cur.githubChanges ?? true);
		Object.assign(cur, { rules, githubChanges, admins: [ME.login], updatedBy: ME.login, updatedAt: new Date().toISOString() });
		save();
		return structuredClone(cur);
	};

	// Space templates: built-ins plus saved ones; POST /spaces applies `templateId` after the core mock creates the space.
	const saved = (): SpaceTemplate[] => ((st.extra.templates as SpaceTemplate[] | undefined) ??= []);
	r['GET /me/space-templates'] = () => ({ templates: structuredClone([...BUILT_IN_TEMPLATES, ...saved()]) });
	r['POST /me/space-templates'] = ({ body }) => {
		const s = server.st(body.sid);
		const name = String(body.name).trim();
		if ([...BUILT_IN_TEMPLATES, ...saved()].some((t) => t.name.toLowerCase() === name.toLowerCase())) throw new MockError(409, 'conflict', `You already have a template called "${name}"`);
		if (saved().length >= MAX_TEMPLATES) throw new MockError(409, 'conflict', `You can keep ${MAX_TEMPLATES} templates at most`);
		const t: SpaceTemplate = { id: id('tpl'), name, description: body.description ?? null, builtIn: false, body: templateFromSpace({ config: s.config, statuses: s.statuses, priorities: s.priorities }) };
		saved().push(t);
		save();
		return structuredClone(t);
	};
	r['DELETE /me/space-templates/:id'] = ({ params }) => {
		if (params.id!.startsWith('builtin:')) throw new MockError(400, 'invalid', 'Built-in templates cannot be deleted');
		if (!saved().some((t) => t.id === params.id)) throw new MockError(404, 'not_found', 'Template not found');
		st.extra.templates = saved().filter((t) => t.id !== params.id);
		save();
		return null;
	};
	const createSpace = r['POST /spaces']!;
	r['POST /spaces'] = (i) => {
		const tid: string | undefined = i.body.templateId;
		const t = tid ? [...BUILT_IN_TEMPLATES, ...saved()].find((x) => x.id === tid) : undefined;
		if (tid && !t) throw new MockError(404, 'not_found', 'Template not found');
		const res = createSpace(t ? { ...i, body: { ...i.body, template: t.body.boardType } } : i) as { space: { id: string } | null };
		if (t && res.space) {
			const s = server.st(res.space.id);
			s.statuses = t.body.statuses.map((x) => ({ id: id('st'), name: x.name, color: x.color, category: x.category }));
			s.priorities = t.body.priorities.map((x) => ({ id: id('pr'), name: x.name, color: x.color }));
			const map = (xs: { id: string; name: string }[]) => new Map(xs.map((x) => [x.name.toLowerCase(), x.id]));
			s.config = { ...applyTemplate(s.config, t.body, map(s.statuses), map(s.priorities)), rev: s.config.rev };
		}
		return res;
	};

	// Organization work types (Fields page). Personal-account spaces are read-only, as in the Worker.
	const orgTypes = (): OrgWorkType[] =>
		((st.extra.orgTypes as OrgWorkType[] | undefined) ??= [
			{ id: 'IT_task', name: 'Task', color: 'YELLOW', description: 'A piece of work', isEnabled: true },
			{ id: 'IT_bug', name: 'Bug', color: 'RED', description: 'A problem that stops something working', isEnabled: true },
			{ id: 'IT_feature', name: 'Feature', color: 'BLUE', description: 'A new ability', isEnabled: false }
		]);
	const orgSpace = (sid: string) => {
		const s = server.st(sid);
		const isOrg = s.space.ownerLogin !== ME.login;
		if (!isOrg) throw new MockError(403, 'forbidden', 'This space belongs to a personal account. Native work types are managed by organizations, so the types here are read-only.');
		if (s.permission !== 'admin') throw new MockError(403, 'forbidden', 'Only organization admins can add or change these types. Ask an admin of the organization.');
		return s;
	};
	r['GET /spaces/:sid/org-work-types'] = ({ params }) => {
		const s = server.st(params.sid!);
		if (s.space.ownerLogin === ME.login)
			return { owner: ME.login, ownerType: 'User', canManage: false, note: 'This space belongs to a personal account. Native work types are managed by organizations, so the types here are read-only.', types: [] };
		const admin = s.permission === 'admin';
		return { owner: s.space.ownerLogin, ownerType: 'Organization', canManage: admin, note: admin ? null : 'Only organization admins can add or change these types. Ask an admin of the organization.', types: structuredClone(orgTypes()) };
	};
	r['POST /spaces/:sid/org-work-types'] = ({ params, body }) => {
		orgSpace(params.sid!);
		if (orgTypes().some((t) => t.name.toLowerCase() === String(body.name).toLowerCase())) throw new MockError(409, 'conflict', `The organization already has a type called ${body.name}`);
		const t: OrgWorkType = { id: id('IT'), name: body.name, color: body.color, description: body.description ?? null, isEnabled: true };
		orgTypes().push(t);
		save();
		return structuredClone(t);
	};
	r['PATCH /spaces/:sid/org-work-types/:tid'] = ({ params, body }) => {
		orgSpace(params.sid!);
		const t = orgTypes().find((x) => x.id === params.tid);
		if (!t) throw new MockError(404, 'not_found', "That work type is not one of the organization's");
		if (body.name && orgTypes().some((x) => x.id !== t.id && x.name.toLowerCase() === String(body.name).toLowerCase())) throw new MockError(409, 'conflict', `The organization already has a type called ${body.name}`);
		for (const k of ['name', 'color', 'description', 'isEnabled'] as const) if (body[k] !== undefined) (t as Record<string, unknown>)[k] = body[k];
		save();
		return structuredClone(t);
	};

	// Automation rules: stored per space; the dry run uses the shared planner on the mock's items.
	type RulesState = { rules: AutomationRule[]; updatedBy: string | null; updatedAt: string | null };
	const rulesState = (sid: string): RulesState => {
		server.st(sid);
		const all = ((st.extra.automationRules as Record<string, RulesState> | undefined) ??= {});
		return (all[sid] ??= { rules: [], updatedBy: null, updatedAt: null });
	};
	r['GET /spaces/:sid/automation-rules'] = ({ params }) => structuredClone(rulesState(params.sid!));
	r['PUT /spaces/:sid/automation-rules'] = ({ params, body }) => {
		if (server.st(params.sid!).permission !== 'admin') throw new MockError(403, 'forbidden', 'Only space admins can change automation rules');
		const cur = rulesState(params.sid!);
		Object.assign(cur, { rules: body.rules, updatedBy: ME.login, updatedAt: new Date().toISOString() });
		save();
		return structuredClone(cur);
	};
	r['POST /spaces/:sid/automation-rules/dry-run'] = ({ params, body }) => {
		const detail = r['GET /spaces/:sid']!({ params: { sid: params.sid! }, query: {}, body: {} }) as SpaceDetail;
		const items = (r['GET /spaces/:sid/items']!({ params: { sid: params.sid! }, query: {}, body: {} }) as { items: Item[] }).items;
		return dryRun(body.rule, items, detail, { space: detail, me: ME.login }, ME.login);
	};

	const m = server as MockServer & { platform?: PlatformState; platformSave?: () => void; platformSendDue?: () => number };
	m.platform = st;
	m.platformSave = save;
	// Sends every filter subscription now (the hourly cron in the Worker), using the mock's own search.
	m.platformSendDue = () => {
		if (!st.email.address || !st.email.verified || !st.email.enabled) return 0;
		let n = 0;
		for (const s of st.subs) {
			const f = server.filters.find((x) => x.id === s.filterId);
			if (!f) continue;
			let titles: string[] = [];
			try {
				const res = r['GET /search']!({ params: {}, query: { q: f.query }, body: {} }) as { results: { item: { key: string; title: string } }[] };
				titles = res.results.slice(0, 50).map((x) => `${x.item.key} ${x.item.title}`);
			} catch {
				titles = [];
			}
			logMail(st, st.email.address, 'filter', `${f.name}: ${titles.length} work ${titles.length === 1 ? 'item' : 'items'}`, titles.join('\n') || 'Nothing matches this filter right now.', {
				href: `/email/unsubscribe?token=mock-unsub.sub:${s.id}`,
				label: 'Stop these emails'
			});
			s.lastSentAt = new Date().toISOString();
			n++;
		}
		save();
		return n;
	};
}
