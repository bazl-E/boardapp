import type { WorkType } from '@boardapp/shared/domain';
import { mapLimit } from './ctx';
import { DOCS } from './gql-docs';
import { GitHubError, type GitHub } from './github';
import { permissionOf, repoParts, type SpaceCtx } from './space';

/**
 * Hybrid work types (Jira's five standard types on GitHub).
 *
 * For each of Epic, Story, Task, Bug and Subtask the owner's native issue type is used when it has
 * one with that name (case-insensitive); otherwise the `type:<name>` label stands in. Other native
 * types (GitHub's "Feature" on personal accounts) are offered too. On read, a `type:` label wins
 * over the native type, and an issue with neither is a Task.
 */

export const STANDARD_TYPES = [
	{ name: 'Epic', label: '904ee2', native: 'PURPLE', level: 1, description: 'A large body of work broken down into stories' },
	{ name: 'Story', label: '63ba3c', native: 'GREEN', level: 0, description: 'A piece of work told from the user\'s side' },
	{ name: 'Task', label: '4bade8', native: 'YELLOW', level: 0, description: 'A piece of work' },
	{ name: 'Bug', label: 'e5493a', native: 'RED', level: 0, description: 'A problem that stops something working' },
	{ name: 'Subtask', label: '4bade8', native: 'BLUE', level: -1, description: 'A smaller piece of a parent item' }
] as const;

/** Native types the owner may be missing; they are created for admins when GitHub allows it. */
const CREATABLE = ['Epic', 'Story', 'Subtask'];

/** GraphQL documents (kept in gql-docs.ts with the others). */
export const WT_DOCS = { IssueTypes: DOCS.IssueTypes, CreateIssueType: DOCS.CreateIssueType };

export interface NativeType {
	id: string;
	name: string;
	color: string | null;
	description: string | null;
	isEnabled?: boolean | null;
}

interface RepoTypes {
	viewerPermission?: string | null;
	owner?: { __typename: string; id: string; login: string } | null;
	issueTypes: { nodes: NativeType[] } | null;
}

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const typeLabel = (name: string) => `type:${name.toLowerCase()}`;
export const isTypeLabel = (l: string) => /^type:/i.test(l);

/** Owners whose native type creation failed (per isolate): not retried on every GET. */
const createFailed = new Set<string>();

/** The repo's enabled native issue types, or null when GitHub does not say (error or no issue types). */
export async function nativeTypes(github: GitHub, fullName: string): Promise<{ types: NativeType[]; repo: RepoTypes | null } | null> {
	const { owner, name } = repoParts(fullName);
	try {
		const d = await github.graphql<{ repository: RepoTypes | null }>(WT_DOCS.IssueTypes, { owner, name });
		const types = (d.repository?.issueTypes?.nodes ?? []).filter((t) => t.isEnabled !== false);
		return { types, repo: d.repository };
	} catch (e) {
		if (e instanceof GitHubError && (e.status === 401 || e.status === 429)) throw e;
		return null;
	}
}

/** Create the missing standard native types for the owner (admins only). Returns the ones made. */
async function createMissing(github: GitHub, repo: RepoTypes, have: NativeType[], login: string): Promise<NativeType[]> {
	const owner = repo.owner;
	if (!owner?.id || createFailed.has(owner.id)) return [];
	const admin = owner.__typename === 'User' ? eq(owner.login, login) : repo.viewerPermission === 'ADMIN';
	if (!admin) return [];
	const made: NativeType[] = [];
	for (const name of CREATABLE) {
		if (have.some((t) => eq(t.name, name))) continue;
		const std = STANDARD_TYPES.find((t) => t.name === name)!;
		try {
			const d = await github.graphql<{ createIssueType: { issueType: NativeType | null } | null }>(WT_DOCS.CreateIssueType, {
				input: { ownerId: owner.id, name, color: std.native, description: std.description, isEnabled: true }
			});
			const t = d.createIssueType?.issueType;
			if (t) made.push(t);
		} catch (e) {
			if (e instanceof GitHubError && (e.status === 401 || e.status === 429)) throw e;
			// No permission, or GitHub does not allow it for this owner: fall back to labels for the rest.
			createFailed.add(owner.id);
			break;
		}
	}
	return made;
}

/** Create missing `type:` labels in every linked repo (writers only; errors are ignored). */
async function ensureLabels(s: SpaceCtx, names: string[]): Promise<void> {
	if (!names.length) return;
	await mapLimit(s.repos.slice(0, 10), 4, async (r) => {
		try {
			const have = await s.github.rest<{ name: string }[]>('GET', `/repos/${r.repo_full_name}/labels?per_page=100`);
			for (const n of names) {
				if (have.some((l) => eq(l.name, typeLabel(n)))) continue;
				const std = STANDARD_TYPES.find((t) => t.name === n);
				await s.github.rest('POST', `/repos/${r.repo_full_name}/labels`, { name: typeLabel(n), color: std?.label ?? 'ededed', description: `Work type: ${n}` });
			}
		} catch (e) {
			if (e instanceof GitHubError && (e.status === 401 || e.status === 429)) throw e;
		}
	});
}

export type WorkTypesMode = 'native' | 'label' | 'hybrid';

/** The space's work types. Writers get missing `type:` labels created; admins get missing native types created when possible. */
export async function resolveWorkTypes(s: SpaceCtx): Promise<{ workTypes: WorkType[]; mode: WorkTypesMode }> {
	const def = s.repos.find((r) => r.repo_node_id === s.config.defaultRepo) ?? s.repos[0];
	if (!def) return { workTypes: [], mode: 'label' };
	const levels = s.config.workTypes.levels;
	const perm = permissionOf(s.project, s.session);
	const got = s.config.workTypes.mode === 'label' ? null : await nativeTypes(s.github, def.repo_full_name);
	let native = got?.types ?? [];
	if (got?.repo && native.length && perm === 'admin') native = [...native, ...(await createMissing(s.github, got.repo, native, s.session.user.login))];

	const workTypes: WorkType[] = [];
	const labelled: string[] = [];
	for (const std of STANDARD_TYPES) {
		const n = native.find((t) => eq(t.name, std.name));
		if (n) workTypes.push({ id: n.id, name: std.name, color: n.color, description: n.description, level: levels[std.name] ?? std.level, source: 'native' });
		else {
			labelled.push(std.name);
			workTypes.push({ id: `label:${typeLabel(std.name)}`, name: std.name, color: '#' + std.label, description: null, level: levels[std.name] ?? std.level, source: 'label' });
		}
	}
	// Extra native types (for example Feature) are offered as standard-level types.
	for (const n of native) {
		if (STANDARD_TYPES.some((t) => eq(t.name, n.name))) continue;
		const level = levels[n.name] ?? (/epic/i.test(n.name) ? 1 : /sub-?task/i.test(n.name) ? -1 : 0);
		workTypes.push({ id: n.id, name: n.name, color: n.color, description: n.description, level, source: 'native' });
	}
	const mode: WorkTypesMode = !labelled.length ? 'native' : labelled.length === STANDARD_TYPES.length ? 'label' : 'hybrid';
	// Custom label types (Work types screen): names in config.workTypes.levels that are neither standard nor native.
	for (const [name, level] of Object.entries(levels)) {
		if (workTypes.some((t) => eq(t.name, name))) continue;
		labelled.push(name);
		workTypes.push({ id: `label:${typeLabel(name)}`, name, color: '#ededed', description: null, level, source: 'label' });
	}
	// REV-10: readers never cause writes; labels are made only for people who can write.
	if (perm !== 'read') await ensureLabels(s, labelled);
	return { workTypes, mode };
}

/**
 * How to write type `type` (null clears it) on an issue in `fullName`.
 * `native`: the native type name to set (null clears it, undefined leaves it alone).
 * `addLabel`: the `type:` label to add; every other `type:` label is removed.
 */
export async function typeWrite(
	s: SpaceCtx,
	fullName: string,
	type: string | null,
	currentNative: string | null
): Promise<{ native: string | null | undefined; addLabel: string | null }> {
	if (s.config.workTypes.mode === 'label') return { native: undefined, addLabel: type ? typeLabel(type) : null };
	if (!type) return { native: currentNative ? null : undefined, addLabel: null };
	const got = await nativeTypes(s.github, fullName);
	if (!got) return { native: type, addLabel: null }; // unknown: try native (create falls back to the label on 422)
	const n = got.types.find((t) => eq(t.name, type));
	if (n) return { native: n.name, addLabel: null };
	return { native: currentNative ? null : undefined, addLabel: typeLabel(type) };
}
