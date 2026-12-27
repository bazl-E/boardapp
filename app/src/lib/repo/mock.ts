import { bucketOf, closedNotPlanned, issueNumberQuery, repoColumn, REPO_PAGE_SIZE, type RepoBoard, type RepoBuckets, type RepoComment, type RepoInfo, type RepoIssue, type RepoIssueDetail, type RepoIssuePage, type RepoPermission } from '@boardapp/shared/repoBoard';
import { MockError, type MockServer } from '../mock/mockServer';
import { renderMarkdown } from '../mock/markdown';
import { ME, USERS } from '../mock/seed';

type Route = (i: { params: Record<string, string>; query: Record<string, string>; body: any }) => unknown;

/**
 * Repository boards in mock mode (lib/repo). Repositories:
 * - acme/app: public, in the mock APP space; signed in you are an admin.
 * - octo/hello: public; signed in you can only read (open issues and comment, not move cards).
 * - acme/web: private: signed out it is "not found or private".
 * - acme/quiet: public with issues turned off.
 * - acme/big: public, 230 open and 120 closed issues, for loading more pages; signed in you can write.
 * - acme/backlog: public, 160 open issues; the 7 in progress are the oldest, so the first page has none of them.
 * Anything else is not found. Changes survive a reload within the tab, like the rest of the mock.
 */
interface MockRepo {
	info: RepoInfo;
	space: string | null;
	permission: RepoPermission;
	issues: (RepoIssue & { body: string })[];
	comments: Record<number, RepoComment[]>;
}

const STORE = 'boardapp-mock-repos';
const at = (d: number) => new Date(Date.UTC(2026, 11, d, 9)).toISOString();
const U = (login: string) => {
	const u = USERS.find((x) => x.login === login)!;
	return { login: u.login, avatarUrl: u.avatarUrl ?? null };
};
const L = (name: string, color: string) => ({ name, color, description: null });

function issue(repo: string, number: number, title: string, extra: Partial<RepoIssue & { body: string }> = {}): RepoIssue & { body: string } {
	return {
		number,
		title,
		state: 'OPEN',
		stateReason: null,
		assignees: [],
		labels: [],
		milestone: null,
		comments: 0,
		author: U('riya-k'),
		createdAt: at(1 + (number % 9)),
		updatedAt: at(2 + (number % 9)),
		closedAt: null,
		url: `https://github.com/${repo}/issues/${number}`,
		body: `Details for #${number}.\n\n- First step\n- Second step`,
		...extra
	};
}

function info(owner: string, name: string, extra: Partial<RepoInfo> = {}): RepoInfo {
	return { owner, name, fullName: `${owner}/${name}`, description: null, private: false, url: `https://github.com/${owner}/${name}`, ownerAvatarUrl: null, hasIssues: true, ...extra };
}

function seed(): Record<string, MockRepo> {
	const bug = L('bug', 'd73a4a');
	const feat = L('enhancement', 'a2eeef');
	const docs = L('documentation', '0075ca');
	const prog = L('in progress', 'fbca04');
	return {
		'acme/app': {
			info: info('acme', 'app', { description: 'The Acme web app: sign-in, billing and the dashboard.' }),
			space: 'APP',
			permission: 'admin',
			issues: [
				issue('acme/app', 11, 'Sign-in redirect loses the page you were on', { labels: [bug], comments: 2 }),
				issue('acme/app', 12, 'Dark mode for the settings pages', { labels: [feat] }),
				issue('acme/app', 13, 'Write the billing FAQ', { labels: [docs], milestone: 'v1.2' }),
				issue('acme/app', 14, 'Export invoices as CSV', { labels: [feat], assignees: [U('sam-ortiz')] }),
				issue('acme/app', 15, 'Dashboard loads slowly with 500 projects', { labels: [bug, prog] }),
				issue('acme/app', 16, 'Remember the last opened tab', { assignees: [U(ME.login)] }),
				issue('acme/app', 17, 'Typo on the pricing page', { state: 'CLOSED', stateReason: 'COMPLETED', closedAt: at(8), labels: [bug] }),
				issue('acme/app', 18, 'Add a Slack integration', { state: 'CLOSED', stateReason: 'NOT_PLANNED', closedAt: at(7), labels: [feat] }),
				issue('acme/app', 19, 'Password reset email goes to spam', { state: 'CLOSED', stateReason: 'COMPLETED', closedAt: at(9), assignees: [U('riya-k')], labels: [bug] })
			],
			comments: {
				11: [
					{ id: 1101, author: U('sam-ortiz'), bodyHTML: '<p>I can reproduce this on Safari.</p>', createdAt: at(4), url: 'https://github.com/acme/app/issues/11#issuecomment-1101' },
					{ id: 1102, author: U('riya-k'), bodyHTML: '<p>Same on Firefox.</p>', createdAt: at(5), url: 'https://github.com/acme/app/issues/11#issuecomment-1102' }
				]
			}
		},
		'octo/hello': {
			info: info('octo', 'hello', { description: 'A small public library.' }),
			space: null,
			permission: 'read',
			issues: [
				issue('octo/hello', 1, 'Support Node 24', { labels: [feat] }),
				issue('octo/hello', 2, 'README example does not run', { labels: [bug, docs], assignees: [U('sam-ortiz')] }),
				issue('octo/hello', 3, 'Publish 2.0', { state: 'CLOSED', stateReason: 'COMPLETED', closedAt: at(6) })
			],
			comments: {}
		},
		'acme/web': {
			info: info('acme', 'web', { private: true, description: 'Marketing site' }),
			space: null,
			permission: 'write',
			issues: [issue('acme/web', 4, 'New hero image')],
			comments: {}
		},
		'acme/quiet': { info: info('acme', 'quiet', { hasIssues: false }), space: null, permission: 'admin', issues: [], comments: {} },
		'acme/big': {
			info: info('acme', 'big', { description: 'A busy repository with hundreds of issues.' }),
			space: null,
			permission: 'write',
			// #1 to #230 open, #231 to #350 closed; a higher number was updated more recently.
			issues: Array.from({ length: 350 }, (_, k) => {
				const n = k + 1;
				const when = new Date(Date.UTC(2026, 9, 1) + n * 3_600_000).toISOString();
				const closed = n > 230;
				return issue('acme/big', n, n === 7 ? 'Crash when opening a huge file' : `Generated issue ${n}`, {
					createdAt: when,
					updatedAt: when,
					labels: [...(n % 5 === 0 ? [bug] : []), ...(n % 7 === 0 ? [L('good first issue', '7057ff')] : [])],
					assignees: n % 4 === 0 ? [U('sam-ortiz')] : [],
					...(closed ? { state: 'CLOSED' as const, stateReason: 'COMPLETED' as const, closedAt: when } : {})
				});
			}),
			comments: {}
		},
		'acme/backlog': {
			info: info('acme', 'backlog', { description: 'Many open issues, few of them picked up.' }),
			space: null,
			permission: 'write',
			issues: Array.from({ length: 160 }, (_, k) => {
				const n = k + 1;
				const when = new Date(Date.UTC(2026, 9, 1) + n * 3_600_000).toISOString();
				return issue('acme/backlog', n, `Backlog issue ${n}`, { createdAt: when, updatedAt: when, assignees: n <= 7 ? [U('sam-ortiz')] : [] });
			}),
			comments: {}
		}
	};
}

export function installRepoBoardMock(server: MockServer): void {
	const r = server.routes as Record<string, Route>;
	let repos: Record<string, MockRepo> = seed();
	try {
		const saved = sessionStorage.getItem(STORE);
		// Repositories added to the seed later appear next to a saved tab's changes.
		if (saved) repos = { ...repos, ...JSON.parse(saved) };
	} catch {
		/* storage blocked: start from the seed */
	}
	const save = () => {
		try {
			sessionStorage.setItem(STORE, JSON.stringify(repos));
		} catch {
			/* storage full or blocked */
		}
	};
	(server as unknown as { repoBoards: Record<string, MockRepo> }).repoBoards = repos;

	const find = (owner: string, repo: string): MockRepo => {
		const m = repos[`${owner}/${repo}`.toLowerCase()];
		if (!m || (m.info.private && !server.signedIn))
			throw new MockError(
				404,
				'not_found',
				server.signedIn
					? 'This repository does not exist, or your GitHub account cannot open it.'
					: 'This repository does not exist, or it is private. Sign in with GitHub to see a private repository you can open.'
			);
		return m;
	};
	const strip = ({ body: _b, ...i }: RepoIssue & { body: string }): RepoIssue => structuredClone(i);
	const issueOf = (m: MockRepo, n: number) => {
		const i = m.issues.find((x) => x.number === Number(n));
		if (!i) throw new MockError(404, 'not_found', 'Not Found');
		return i;
	};
	const canWrite = (m: MockRepo) => ['write', 'maintain', 'admin'].includes(m.permission);

	r['GET /gh/:owner/:repo'] = ({ params }): RepoBoard => {
		const m = find(params.owner!, params.repo!);
		return {
			repo: structuredClone(m.info),
			labels: m.info.hasIssues ? [...new Map(m.issues.flatMap((i) => i.labels.map((l) => [l.name, { name: l.name, color: l.color }] as const))).values()].sort((x, y) => x.name.localeCompare(y.name)) : [],
			milestones: m.info.hasIssues ? [...new Set(m.issues.map((i) => i.milestone).filter((x): x is string => !!x))].sort() : [],
			viewer: server.signedIn ? { signedIn: true, login: ME.login, permission: m.permission, space: m.space ? { key: m.space } : null } : { signedIn: false, login: null, permission: 'none', space: null },
			fetchedAt: new Date().toISOString()
		};
	};
	// GitHub's issue list and search, as the Worker uses them: one state, newest update first, pages of 100.
	r['GET /gh/:owner/:repo/issues'] = ({ params, query }): RepoIssuePage => {
		const m = find(params.owner!, params.repo!);
		if (!m.info.hasIssues) throw new MockError(404, 'not_found', 'Issues are turned off for this repository.');
		const state = query.state === 'closed' ? 'CLOSED' : 'OPEN';
		const page = Math.max(1, Number(query.page) || 1);
		let list = m.issues.filter((i) => i.state === state);
		// Column totals on the first page, as the Worker gives them (counted or from GitHub's search).
		const buckets = (all: RepoIssue[]): RepoBuckets | null => {
			if (page !== 1) return null;
			if (state === 'OPEN') {
				const todo = all.filter((i) => repoColumn(i) === 'todo').length;
				return { todo, inprogress: all.length - todo };
			}
			const notplanned = all.filter(closedNotPlanned).length;
			return { done: all.length - notplanned, notplanned };
		};
		const n = issueNumberQuery(query.q);
		if (n != null && !query.before) {
			const one = page === 1 ? list.filter((i) => i.number === n) : [];
			return { issues: one.map(strip), total: one.length, nextPage: null, capped: false, nextBefore: null, buckets: buckets(one) };
		}
		const q = query.q?.trim().toLowerCase();
		if (q) list = list.filter((i) => `${i.title}\n${i.body}`.toLowerCase().includes(q));
		// Lists arrive as JSON, as GitHub's search gets them: any value of one list, every list.
		const listOf = (k: string): string[] => (query[k] ? (JSON.parse(query[k]) as string[]).map((x) => x.toLowerCase()) : []);
		const [people, labels, miles, authors] = ['assignees', 'labels', 'milestones', 'authors'].map(listOf) as [string[], string[], string[], string[]];
		if (people.length) list = list.filter((i) => (people.includes('-') && !i.assignees.length) || i.assignees.some((a) => people.includes(a.login.toLowerCase())));
		if (labels.length) list = list.filter((i) => i.labels.some((l) => labels.includes(l.name.toLowerCase())));
		if (miles.length) list = list.filter((i) => (miles.includes('-') && !i.milestone) || (!!i.milestone && miles.includes(i.milestone.toLowerCase())));
		if (authors.length) list = list.filter((i) => !!i.author && authors.includes(i.author.login.toLowerCase()));
		list = [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
		// Load more in one column: its own issues, from the time where the loaded cards end.
		if (query.before) {
			const from = list.filter((i) => i.updatedAt <= query.before! && (!query.bucket || bucketOf(i) === query.bucket));
			const part = from.slice(0, REPO_PAGE_SIZE);
			return { issues: part.map(strip), total: null, nextPage: null, capped: false, nextBefore: from.length > part.length ? part.at(-1)!.updatedAt : null, buckets: null };
		}
		const end = page * REPO_PAGE_SIZE;
		return { issues: list.slice(end - REPO_PAGE_SIZE, end).map(strip), total: page === 1 ? list.length : null, nextPage: end < list.length ? page + 1 : null, capped: false, nextBefore: end < list.length ? list[end - 1]!.updatedAt : null, buckets: buckets(list) };
	};
	r['GET /gh/:owner/:repo/issues/:n'] = ({ params }): RepoIssueDetail => {
		const m = find(params.owner!, params.repo!);
		const i = issueOf(m, Number(params.n));
		const comments = m.comments[i.number] ?? [];
		return { ...strip(i), isPullRequest: false, bodyHTML: renderMarkdown(i.body), commentList: structuredClone(comments), moreComments: false };
	};
	r['PATCH /gh/:owner/:repo/issues/:n'] = ({ params, body }): RepoIssue => {
		const m = find(params.owner!, params.repo!);
		if (!canWrite(m)) throw new MockError(403, 'forbidden', 'Must have push access to this repository.');
		const i = issueOf(m, Number(params.n));
		const now = new Date().toISOString();
		if (body.state === 'closed') Object.assign(i, { state: 'CLOSED', stateReason: body.stateReason === 'not_planned' ? 'NOT_PLANNED' : 'COMPLETED', closedAt: now });
		if (body.state === 'open') Object.assign(i, { state: 'OPEN', stateReason: 'REOPENED', closedAt: null });
		if (body.assignees) i.assignees = (body.assignees as string[]).map((l) => (USERS.some((u) => u.login === l) ? U(l) : { login: l, avatarUrl: null }));
		if (body.labels) i.labels = i.labels.filter((l) => (body.labels as string[]).includes(l.name));
		i.updatedAt = now;
		save();
		return strip(i);
	};
	r['POST /gh/:owner/:repo/issues'] = ({ params, body }): RepoIssue => {
		const m = find(params.owner!, params.repo!);
		if (!m.info.hasIssues) throw new MockError(410, 'gone', 'Issues are turned off for this repository.');
		const number = Math.max(0, ...m.issues.map((i) => i.number)) + 1;
		const now = new Date().toISOString();
		const i = issue(m.info.fullName, number, body.title, { body: body.body ?? '', author: { login: ME.login, avatarUrl: null }, createdAt: now, updatedAt: now });
		m.issues.unshift(i);
		save();
		return strip(i);
	};
	r['POST /gh/:owner/:repo/issues/:n/comments'] = ({ params, body }): RepoComment => {
		const m = find(params.owner!, params.repo!);
		const i = issueOf(m, Number(params.n));
		const c: RepoComment = { id: Date.now(), author: { login: ME.login, avatarUrl: null }, bodyHTML: renderMarkdown(body.body), createdAt: new Date().toISOString(), url: `${i.url}#issuecomment-new` };
		(m.comments[i.number] ??= []).push(c);
		i.comments++;
		save();
		return structuredClone(c);
	};
}
