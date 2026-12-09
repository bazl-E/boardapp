// Mock routes for the PLATFORM round 4 features: email settings and the dev mail catcher, filter email
// subscriptions. State lives in sessionStorage of its own (the core mock snapshot does not know these fields).
import type { DevMailMessage, EmailSettings, FilterSubscription } from '@boardapp/shared/email';
import { MockError, type MockServer } from './server';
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
	void ME;
}
