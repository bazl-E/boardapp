import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/index';
import {
	APP_WRITE_WINDOW_MS,
	appWritesBefore,
	checkGithubChanges,
	eventsFor,
	GH_MAX_ISSUES,
	GH_MAX_NOTIFY,
	recordAppWrites,
	type TimelineEvent
} from '../src/github-notify';
import { notify, wants, DEFAULT_PREFS } from '../src/notify';
import type { RepoRow, SpaceRow } from '../src/space';
import { project, REPO, seedSpace } from './fixtures';
import { call, json, mockGitHub, signIn } from './helpers';

afterEach(() => vi.unstubAllGlobals());

const uniq = (p: string) => `${p}${Math.floor(Math.random() * 1e8)}`;
const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const at = (secAgo: number) => new Date(NOW - secAgo * 1000).toISOString();
let evSeq = 0;
const eid = () => `EV_${++evSeq}_${Math.floor(Math.random() * 1e8)}`;

interface People {
	actor: string;
	assignee: { login: string; userId: string };
	author: { login: string; userId: string };
	other: { login: string; userId: string };
}

async function people(): Promise<People> {
	const a = uniq('as');
	const b = uniq('au');
	const o = uniq('ot');
	const assignee = await signIn(a);
	const author = await signIn(b);
	const other = await signIn(o);
	return { actor: uniq('gh'), assignee: { login: a, userId: assignee.userId }, author: { login: b, userId: author.userId }, other: { login: o, userId: other.userId } };
}

async function space(): Promise<{ row: SpaceRow; repos: RepoRow[] }> {
	const u = await signIn(uniq('own'));
	const sid = await seedSpace(u.userId);
	const row = await env.DB.prepare('select id, project_node_id, owner_login, owner_type, project_number, key, sync_mode from spaces where id = ?1').bind(sid).first<SpaceRow>();
	const repos = (await env.DB.prepare('select repo_node_id, repo_full_name, webhook_id from space_repos where space_id = ?1').bind(sid).all<RepoRow>()).results;
	return { row: row!, repos };
}

/** A GithubTimeline node for issue `n` of the space's Project. */
function tissue(n: number, pid: string, p: People, events: TimelineEvent[], more = false) {
	return {
		id: `I_${n}`,
		number: n,
		title: `Issue ${n}`,
		author: { login: p.author.login },
		assignees: { nodes: [{ login: p.assignee.login }] },
		repository: { id: REPO.id },
		projectItems: { nodes: [{ project: { id: pid } }] },
		timelineItems: { pageInfo: { hasNextPage: more }, nodes: events }
	};
}

const ev = {
	assigned: (actor: string, who: string, s = 60): TimelineEvent => ({ __typename: 'AssignedEvent', id: eid(), createdAt: at(s), actor: { login: actor }, assignee: { login: who } }),
	unassigned: (actor: string, who: string, s = 60): TimelineEvent => ({ __typename: 'UnassignedEvent', id: eid(), createdAt: at(s), actor: { login: actor }, assignee: { login: who } }),
	labeled: (actor: string, s = 60): TimelineEvent => ({ __typename: 'LabeledEvent', id: eid(), createdAt: at(s), actor: { login: actor }, label: { name: 'bug' } }),
	unlabeled: (actor: string, s = 60): TimelineEvent => ({ __typename: 'UnlabeledEvent', id: eid(), createdAt: at(s), actor: { login: actor }, label: { name: 'bug' } }),
	closed: (actor: string, s = 60): TimelineEvent => ({ __typename: 'ClosedEvent', id: eid(), createdAt: at(s), actor: { login: actor }, stateReason: 'COMPLETED' }),
	reopened: (actor: string, s = 60): TimelineEvent => ({ __typename: 'ReopenedEvent', id: eid(), createdAt: at(s), actor: { login: actor } }),
	renamed: (actor: string, s = 60): TimelineEvent => ({ __typename: 'RenamedTitleEvent', id: eid(), createdAt: at(s), actor: { login: actor }, previousTitle: 'Old', currentTitle: 'New title' }),
	comment: (actor: string, body: string, s = 60): TimelineEvent => ({ __typename: 'IssueComment', id: eid(), createdAt: at(s), author: { login: actor }, body }),
	status: (actor: string, pid: string, s = 60, wasAutomated = false): TimelineEvent => ({
		__typename: 'ProjectV2ItemStatusChangedEvent',
		id: eid(),
		createdAt: at(s),
		actor: { login: actor },
		previousStatus: 'To Do',
		status: 'In Progress',
		wasAutomated,
		project: { id: pid }
	})
};

async function inbox(userId: string) {
	return (await env.DB.prepare('select kind, summary, actor_login, burst_count from notifications where user_id = ?1 order by rowid').bind(userId).all<{ kind: string; summary: string; actor_login: string; burst_count: number }>())
		.results;
}

const opts = { now: NOW, access: async () => true };

describe('timeline events to notifications', () => {
	const f = { spaceId: 's', spaceKey: 'APP', issueId: 'I_1', key: 'APP-1', number: 1, title: 'Fix login', assignees: ['bob'], author: 'carol' };
	it('maps every kind, with the GitHub user as the actor', () => {
		const one = (e: TimelineEvent) => eventsFor(f, e, 'P').map((x) => [x.kind, x.summary, x.targets ?? null, x.actor, x.fromGithub]);
		expect(one(ev.assigned('dave', 'erin'))).toEqual([['assigned', 'assigned you APP-1: Fix login', ['erin'], 'dave', true]]);
		expect(one(ev.unassigned('dave', 'bob'))).toEqual([['unassigned', 'took you off APP-1: Fix login', ['bob'], 'dave', true]]);
		expect(one(ev.labeled('dave'))).toEqual([['labeled', 'added the label bug to APP-1', null, 'dave', true]]);
		expect(one(ev.unlabeled('dave'))).toEqual([['labeled', 'removed the label bug from APP-1', null, 'dave', true]]);
		expect(one(ev.closed('dave'))).toEqual([['status_changed', 'closed APP-1', null, 'dave', true]]);
		expect(one(ev.reopened('dave'))).toEqual([['status_changed', 'reopened APP-1', null, 'dave', true]]);
		expect(one(ev.renamed('dave'))).toEqual([['renamed', 'renamed APP-1 to New title', null, 'dave', true]]);
		expect(one(ev.status('dave', 'P'))).toEqual([['status_changed', 'moved APP-1 to In Progress', null, 'dave', true]]);
		// Another Project's status, or GitHub's own Project workflow: nothing.
		expect(one(ev.status('dave', 'OTHER'))).toEqual([]);
		expect(one(ev.status('dave', 'P', 60, true))).toEqual([]);
		// A comment: mentioned people hear "mentioned", the rest "commented".
		expect(one(ev.comment('dave', 'ping @Erin'))).toEqual([
			['mentioned', 'mentioned you in a comment on APP-1', ['erin'], 'dave', true],
			['commented', 'commented on APP-1', null, 'dave', true]
		]);
	});

	it('the personal toggle only drops github.com changes', () => {
		const off = { ...DEFAULT_PREFS, githubChanges: false };
		const e = { kind: 'commented' as const, spaceId: 's', assignees: ['bob'] };
		expect(wants(off, { ...e, fromGithub: true }, 'bob')).toBe(false);
		expect(wants(off, e, 'bob')).toBe(true);
		expect(wants(DEFAULT_PREFS, { ...e, fromGithub: true }, 'bob')).toBe(true);
	});

	it('knows which app routes make which timeline events', () => {
		expect(appWritesBefore('PATCH /items/:iid', { iid: 'I_1' }, { sid: 's', title: 'x', assignees: [], body: 'y' })).toEqual([
			{ issueId: 'I_1', kind: 'title' },
			{ issueId: 'I_1', kind: 'assign' }
		]);
		expect(appWritesBefore('PATCH /items/:iid/fields', { iid: 'I_1' }, { sid: 's', field: 'priority', value: 'p' })).toEqual([]);
		expect(appWritesBefore('PATCH /items/:iid/fields', { iid: 'I_1' }, { sid: 's', field: 'status', value: 'st' })).toEqual([{ issueId: 'I_1', kind: '*' }]);
		expect(appWritesBefore('POST /items/:iid/comments', { iid: 'I_1' }, { sid: 's', body: 'hi' })).toEqual([{ issueId: 'I_1', kind: 'comment' }]);
		expect(
			appWritesBefore('POST /batch', {}, { sid: 's', ops: [{ op: 'labels', itemId: 'I_2', add: ['a'], remove: [] }, { op: 'rank', itemId: 'I_3', afterItemId: null }] })
		).toEqual([{ issueId: 'I_2', kind: 'label' }]);
		expect(appWritesBefore('PUT /items/:iid/watch', { iid: 'I_1' }, {})).toEqual([]);
		expect(appWritesBefore('POST /spaces/:sid/sprints/:spid/complete', { sid: 'S', spid: 'x' }, {})).toEqual([{ issueId: 'space:S', kind: '*' }]);
	});
});

describe('github.com changes check', () => {
	it('notifies for each kind through notify(): assignee, author, mentioned people; never the actor', async () => {
		const p = await people();
		const s = await space();
		const pid = s.row.project_node_id;
		const gh = mockGitHub().graphql('GithubTimeline', {
			nodes: [
				tissue(1, pid, p, [ev.assigned(p.actor, p.assignee.login, 120), ev.comment(p.actor, `look @${p.other.login}`, 100), ev.status(p.actor, pid, 80)]),
				tissue(2, pid, p, [ev.renamed(p.actor, 70), ev.labeled(p.actor, 65)])
			]
		});
		const r = await checkGithubChanges(env, 'gho_test', s, ['I_1', 'I_2'], opts);
		expect(r.notified).toHaveLength(5);
		expect(r.pending).toEqual([]);
		const v = gh.gqlCalls('GithubTimeline')[0]!.variables;
		expect(v.ids).toEqual(['I_1', 'I_2']);
		// First check of a space: ten minutes back.
		expect(v.since).toBe(new Date(NOW - 10 * 60_000).toISOString());
		expect((await inbox(p.assignee.userId)).map((x) => [x.kind, x.summary, x.actor_login])).toEqual([
			['assigned', 'assigned you APP-1: Issue 1', p.actor],
			['commented', 'commented on APP-1', p.actor],
			['status_changed', 'moved APP-1 to In Progress', p.actor],
			['renamed', 'renamed APP-2 to New title', p.actor],
			['labeled', 'added the label bug to APP-2', p.actor]
		]);
		expect((await inbox(p.author.userId)).map((x) => x.kind)).toEqual(['commented', 'status_changed', 'renamed', 'labeled']);
		expect((await inbox(p.other.userId)).map((x) => x.kind)).toEqual(['mentioned']);
		// The same events again (the next poll overlaps): nothing new.
		const again = await checkGithubChanges(env, 'gho_test', s, ['I_1', 'I_2'], { ...opts, now: NOW + 30_000 });
		expect(again.notified).toEqual([]);
		expect(await inbox(p.assignee.userId)).toHaveLength(5);
		// The watermark moved: the next read starts five minutes before this check.
		expect(gh.gqlCalls('GithubTimeline')[1]!.variables.since).toBe(new Date(NOW - 5 * 60_000).toISOString());
	});

	it('closed, reopened, unassigned and unlabeled notify too; issues outside the Project and bot workflows do not', async () => {
		const p = await people();
		const s = await space();
		const pid = s.row.project_node_id;
		mockGitHub().graphql('GithubTimeline', {
			nodes: [
				tissue(3, pid, p, [ev.closed(p.actor, 100), ev.reopened(p.actor, 90), ev.unassigned(p.actor, p.assignee.login, 80), ev.unlabeled(p.actor, 70)]),
				{ ...tissue(4, pid, p, [ev.closed(p.actor, 60)]), projectItems: { nodes: [{ project: { id: 'ANOTHER' } }] } },
				tissue(5, pid, p, [ev.closed('github-project-automation[bot]', 50)])
			]
		});
		const r = await checkGithubChanges(env, 'gho_test', s, ['I_3', 'I_4', 'I_5'], opts);
		expect(r.notified).toHaveLength(4);
		expect(r.skipped).toHaveLength(1); // the bot
		// closed and reopened fold into one status row (same item and kind within a minute). "Taken off an item" is off
		// in the default settings, so the unassigned event reaches nobody here.
		expect((await inbox(p.assignee.userId)).map((x) => [x.kind, x.summary, x.burst_count])).toEqual([
			['status_changed', 'reopened APP-3', 2],
			['labeled', 'removed the label bug from APP-3', 1]
		]);
		await env.DB.prepare('insert into notification_prefs (user_id, events) values (?1, ?2)').bind(p.other.userId, JSON.stringify(['unassigned'])).run();
		mockGitHub().graphql('GithubTimeline', { nodes: [tissue(13, pid, p, [ev.unassigned(p.actor, p.other.login, 40)])] });
		await checkGithubChanges(env, 'gho_test', s, ['I_13'], opts);
		expect((await inbox(p.other.userId)).map((x) => [x.kind, x.summary])).toEqual([['unassigned', 'took you off APP-13: Issue 13']]);
	});

	it('exactly once: two polls at the same moment send each event once', async () => {
		const p = await people();
		const s = await space();
		const pid = s.row.project_node_id;
		mockGitHub().graphql('GithubTimeline', { nodes: [tissue(6, pid, p, [ev.assigned(p.actor, p.assignee.login, 90), ev.comment(p.actor, 'done?', 80)])] });
		const [a, b] = await Promise.all([checkGithubChanges(env, 'gho_test', s, ['I_6'], opts), checkGithubChanges(env, 'gho_test', s, ['I_6'], opts)]);
		expect(a.notified.length + b.notified.length).toBe(2);
		expect(new Set([...a.notified, ...b.notified]).size).toBe(2);
		expect((await inbox(p.assignee.userId)).map((x) => [x.kind, x.burst_count])).toEqual([
			['assigned', 1],
			['commented', 1]
		]);
	});

	it('skips changes the app or MCP made (same person, item and kind, close in time), not other ones', async () => {
		const p = await people();
		const s = await space();
		const pid = s.row.project_node_id;
		await recordAppWrites(env, p.actor, [{ issueId: 'I_7', kind: 'assign' }], NOW - 60_000);
		// Long ago: no longer the same change.
		await recordAppWrites(env, p.actor, [{ issueId: 'I_7', kind: 'label' }], NOW - 60_000 - APP_WRITE_WINDOW_MS - 120_000);
		mockGitHub().graphql('GithubTimeline', {
			nodes: [
				tissue(7, pid, p, [
					ev.assigned(p.actor, p.assignee.login, 58), // made in the app: skipped
					ev.comment(p.actor, 'from github.com', 50), // another kind: sent
					ev.labeled(p.actor, 40), // the label write is too old to match: sent
					ev.assigned(p.other.login, p.assignee.login, 30) // someone else: sent
				])
			]
		});
		const r = await checkGithubChanges(env, 'gho_test', s, ['I_7'], opts);
		expect(r.skipped).toHaveLength(1);
		expect(r.notified).toHaveLength(3);
		expect((await inbox(p.assignee.userId)).map((x) => [x.kind, x.actor_login])).toEqual([
			['commented', p.actor],
			['labeled', p.actor],
			['assigned', p.other.login]
		]);
	});

	it('space-wide app writes (status remap, sprint completion) cover every item of the space', async () => {
		const p = await people();
		const s = await space();
		const pid = s.row.project_node_id;
		await recordAppWrites(env, p.actor, [{ issueId: `space:${s.row.id}`, kind: 'state' }], NOW - 60_000);
		mockGitHub().graphql('GithubTimeline', { nodes: [tissue(8, pid, p, [ev.status(p.actor, pid, 55), ev.comment(p.actor, 'hi', 50)])] });
		const r = await checkGithubChanges(env, 'gho_test', s, ['I_8'], opts);
		expect(r.skipped).toHaveLength(1);
		expect((await inbox(p.assignee.userId)).map((x) => x.kind)).toEqual(['commented']);
	});

	it('app routes record their writes before the write (also when GitHub then fails)', async () => {
		const u = await signIn(uniq('rec'));
		const sid = await seedSpace(u.userId);
		mockGitHub(); // no replies: the handler fails after the record
		const res = await call('/api/items/I_REC/comments', { method: 'POST', cookie: u.cookie, body: json({ sid, body: 'hi' }) });
		expect(res.status).toBeGreaterThanOrEqual(400);
		const rows = (await env.DB.prepare('select actor_login, kind from app_writes where issue_node_id = ?1').bind('I_REC').all()).results;
		expect(rows).toEqual([{ actor_login: expect.stringMatching(/^rec/), kind: 'comment' }]);
	});

	it('space toggle off: nothing is read or sent; personal toggle off: that person is left out', async () => {
		const p = await people();
		const s = await space();
		const pid = s.row.project_node_id;
		await env.DB.prepare('insert into space_notification_rules (space_id, github_changes) values (?1, 0)').bind(s.row.id).run();
		const gh = mockGitHub().graphql('GithubTimeline', { nodes: [tissue(9, pid, p, [ev.comment(p.actor, 'x', 60)])] });
		const off = await checkGithubChanges(env, 'gho_test', s, ['I_9'], opts);
		expect(off.off).toBe(true);
		expect(gh.gqlCalls('GithubTimeline')).toHaveLength(0);
		expect(await inbox(p.assignee.userId)).toEqual([]);
		// Back on: only changes from then on (the comment before stays quiet).
		await env.DB.prepare('update space_notification_rules set github_changes = 1 where space_id = ?1').bind(s.row.id).run();
		const later = await checkGithubChanges(env, 'gho_test', s, ['I_9'], { ...opts, now: NOW + 6 * 60_000 });
		expect(later.notified).toEqual([]);

		// Personal toggle: the assignee turns github.com changes off, the author keeps them.
		await call('/api/me/notification-prefs', {
			method: 'PUT',
			cookie: (await signInAs(p.assignee.userId)).cookie,
			body: json({ pushEnabled: true, events: DEFAULT_PREFS.events, mutedSpaces: [], onlyMyItems: false, githubChanges: false })
		});
		const s2 = await space();
		mockGitHub().graphql('GithubTimeline', { nodes: [tissue(10, s2.row.project_node_id, p, [ev.comment(p.actor, 'y', 60)])] });
		await checkGithubChanges(env, 'gho_test', s2, ['I_10'], opts);
		expect(await inbox(p.assignee.userId)).toEqual([]);
		expect((await inbox(p.author.userId)).map((x) => x.kind)).toEqual(['commented']);
		// App-made notifications still reach them.
		await notify(env, { kind: 'commented', spaceId: s2.row.id, issueId: 'I_10', issueKey: 'APP-10', actor: p.actor, summary: 'commented on APP-10', assignees: [p.assignee.login] }, opts);
		expect((await inbox(p.assignee.userId)).map((x) => x.kind)).toEqual(['commented']);
	});

	it('caps: five notifying events per check, the rest on the next one; at most 20 issues per read', async () => {
		const p = await people();
		const s = await space();
		const pid = s.row.project_node_id;
		const events = Array.from({ length: 8 }, (_, i) => ev.comment(p.actor, `c${i}`, 200 - i * 10));
		const gh = mockGitHub().graphql('GithubTimeline', { nodes: [tissue(11, pid, p, events)] });
		const first = await checkGithubChanges(env, 'gho_test', s, ['I_11'], opts);
		expect(first.notified).toHaveLength(GH_MAX_NOTIFY);
		expect(first.pending).toEqual(['I_11']);
		// The next check reads the pending issue even though no id changed, from before the first unsent event.
		const second = await checkGithubChanges(env, 'gho_test', s, [], { ...opts, now: NOW + 30_000 });
		expect(second.notified).toHaveLength(3);
		expect(second.pending).toEqual([]);
		expect(gh.gqlCalls('GithubTimeline')[1]!.variables).toMatchObject({ ids: ['I_11'], since: new Date(Date.parse(events[5]!.createdAt!) - 5 * 60_000).toISOString() });
		expect(new Set([...first.notified, ...second.notified]).size).toBe(8);

		// 25 changed issues: one read of 20, five wait.
		const ids = Array.from({ length: 25 }, (_, i) => `I_X${i}`);
		const gh2 = mockGitHub().graphql('GithubTimeline', { nodes: [] });
		const s3 = await space();
		const r = await checkGithubChanges(env, 'gho_test', s3, ids, opts);
		expect(gh2.gqlCalls('GithubTimeline')[0]!.variables.ids).toHaveLength(GH_MAX_ISSUES);
		expect(r.pending).toEqual(ids.slice(GH_MAX_ISSUES));
	});

	it('an outgoing-request budget is shared by the check (access checks and pushes)', async () => {
		const p = await people();
		const s = await space();
		const pid = s.row.project_node_id;
		// Watchers need an access check each: with a budget of 4, the check stops before running out.
		await env.DB.prepare('insert into watches (user_id, space_id, issue_node_id) values (?1, ?2, ?3)').bind(p.other.userId, s.row.id, 'I_12').run();
		let checks = 0;
		mockGitHub().graphql('GithubTimeline', { nodes: [tissue(12, pid, p, Array.from({ length: 4 }, (_, i) => ev.labeled(p.actor, 100 - i * 10)))] });
		const r = await checkGithubChanges(env, 'gho_test', s, ['I_12'], { ...opts, budget: 4, access: async () => (checks++, true) });
		// Each event spends one access check; below three left, the rest waits.
		expect(checks).toBe(2);
		expect(r.notified).toHaveLength(2);
		expect(r.pending).toEqual(['I_12']);
	});
});

describe('wired to the changes poll and webhooks', () => {
	it('GET /spaces/:sid/changes reads the timelines after answering and notifies', async () => {
		const p = await people();
		const poller = await signIn(uniq('poll'));
		const sid = await seedSpace(poller.userId);
		const pid = (await env.DB.prepare('select project_node_id from spaces where id = ?1').bind(sid).first<{ project_node_id: string }>())!.project_node_id;
		const recent = (s: number) => new Date(Date.now() - s * 1000).toISOString();
		const gh = mockGitHub()
			.graphql('Changes', { project: { id: pid, updatedAt: '2020-01-01T00:00:00Z' }, search: { issueCount: 1, nodes: [{ __typename: 'Issue', id: 'I_20' }] } })
			.graphql('Space', { project: project(), issues: [] })
			.graphql('GithubTimeline', { nodes: [tissue(20, pid, p, [{ ...ev.assigned(p.actor, p.assignee.login), createdAt: recent(30) }])] });
		const res = await call(`/api/spaces/${sid}/changes?since=2026-12-01T00:00:00.000Z`, { cookie: poller.cookie });
		expect(res.status).toBe(200);
		expect(((await res.json()) as { ids: string[] }).ids).toEqual(['I_20']);
		expect(gh.gqlCalls('GithubTimeline')[0]!.variables.ids).toEqual(['I_20']);
		expect((await inbox(p.assignee.userId)).map((x) => [x.kind, x.actor_login])).toEqual([['assigned', p.actor]]);
	});

	it('webhook issue events read with the Automation person, or wait as pending without one', async () => {
		const p = await people();
		const auto = await signIn(uniq('auto'));
		const sid = await seedSpace(auto.userId);
		const repo = `acme/${uniq('wh')}`;
		await env.DB.prepare("update space_repos set repo_full_name = ?1 where space_id = ?2").bind(repo, sid).run();
		await env.DB.prepare("update spaces set sync_mode = 'webhook' where id = ?1").bind(sid).run();
		const pid = (await env.DB.prepare('select project_node_id from spaces where id = ?1').bind(sid).first<{ project_node_id: string }>())!.project_node_id;
		const recent = (s: number) => new Date(Date.now() - s * 1000).toISOString();
		const gh = mockGitHub().graphql('GithubTimeline', { nodes: [tissue(21, pid, p, [{ ...ev.comment(p.actor, 'from the web'), createdAt: recent(20) }])] });
		// No consent: nothing is read, the issue waits.
		expect((await deliver('issue_comment', { repository: { full_name: repo }, issue: { node_id: 'I_21' }, sender: { login: p.actor } })).status).toBe(202);
		expect(gh.gqlCalls('GithubTimeline')).toHaveLength(0);
		const st = await env.DB.prepare('select pending from github_sync_state where space_id = ?1').bind(sid).first<{ pending: string }>();
		expect(JSON.parse(st!.pending)).toEqual(['I_21']);
		// With the Automation person's session: read and sent.
		await env.DB.prepare('insert into automation_consent (space_id, user_id, login, consented_at) values (?1, ?2, ?3, ?4)').bind(sid, auto.userId, 'auto', new Date().toISOString()).run();
		expect((await deliver('issues', { repository: { full_name: repo }, issue: { node_id: 'I_21' }, sender: { login: p.actor } })).status).toBe(202);
		expect(gh.gqlCalls('GithubTimeline')[0]!.variables.ids).toEqual(['I_21']);
		expect((await inbox(p.assignee.userId)).map((x) => [x.kind, x.actor_login])).toEqual([['commented', p.actor]]);
	});

	it('the space toggle round-trips through the rules routes; a PUT without it keeps it', async () => {
		const admin = await signIn(uniq('adm'));
		const sid = await seedSpace(admin.userId);
		const adminProject = { ...project(), repositories: { nodes: [{ ...project().repositories.nodes[0]!, viewerPermission: 'ADMIN' }] } };
		mockGitHub().graphql('Space', { project: adminProject, issues: [] }).on('GET', /^\/repos\/acme\/web\/collaborators/, []);
		const get = async () => (await (await call(`/api/spaces/${sid}/notification-rules`, { cookie: admin.cookie })).json()) as { githubChanges: boolean; rules: object };
		expect((await get()).githubChanges).toBe(true);
		const put = (body: unknown) => call(`/api/spaces/${sid}/notification-rules`, { method: 'PUT', cookie: admin.cookie, body: json(body) });
		expect(((await (await put({ rules: {}, githubChanges: false })).json()) as { githubChanges: boolean }).githubChanges).toBe(false);
		const rules = { commented: { assignee: true, reporter: false, watchers: false, admins: false, users: [] } };
		await put({ rules });
		expect(await get()).toMatchObject({ githubChanges: false, rules });
		// MCP can flip only the toggle: rules stay.
		await put({ githubChanges: true });
		expect(await get()).toMatchObject({ githubChanges: true, rules });
	});
});

async function signInAs(userId: string): Promise<{ cookie: string }> {
	const { randomToken, sha256Hex, encryptString } = await import('../src/crypto');
	const secret = randomToken();
	await env.DB.prepare('insert into sessions (id, user_id, token_ciphertext, scopes, expires_at) values (?1, ?2, ?3, ?4, ?5)')
		.bind(await sha256Hex(secret), userId, await encryptString('gho_test', env.SESSION_KEY), 'repo,project', new Date(Date.now() + 86400_000).toISOString())
		.run();
	return { cookie: `session=${secret}` };
}

async function sign(body: string, secret = 'test'): Promise<string> {
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
	return 'sha256=' + [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function deliver(event: string, payload: unknown) {
	const body = json(payload);
	return call('/api/webhooks/github', {
		method: 'POST',
		csrf: false,
		body,
		headers: { 'x-hub-signature-256': await sign(body), 'x-github-delivery': crypto.randomUUID(), 'x-github-event': event }
	});
}
