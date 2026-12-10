/**
 * Item keys. One repo: `APP-123`. Several repos: `APP-web-123` (repo name segment, so
 * numbers stay unique). In single-repo spaces `APP-web-123` is also accepted when parsing.
 */

export interface KeyRepo {
	id: string;
	name: string; // repo name without owner
}

export interface ParsedKey {
	spaceKey: string;
	repoName: string | null;
	number: number;
}

export function formatKey(spaceKey: string, number: number, repoName?: string | null, multiRepo = false): string {
	if (multiRepo && repoName) return `${spaceKey}-${repoName}-${number}`;
	return `${spaceKey}-${number}`;
}

/** Key for an item given the space's linked repos. */
export function itemKey(spaceKey: string, repos: KeyRepo[], repoId: string, number: number): string {
	const multi = repos.length > 1;
	const repo = repos.find((r) => r.id === repoId);
	return formatKey(spaceKey, number, repo?.name ?? null, multi);
}

/** Parse `APP-123` or `APP-web-123` (case-insensitive space key). Repo names may contain dashes. */
export function parseKey(input: string): ParsedKey | null {
	const s = input.trim();
	const m = /^([A-Za-z][A-Za-z0-9]{1,9})-(?:([A-Za-z0-9._-]+)-)?(\d+)$/.exec(s);
	if (!m) return null;
	const n = Number(m[3]);
	if (!Number.isSafeInteger(n) || n <= 0) return null;
	return { spaceKey: m[1]!.toUpperCase(), repoName: m[2] ?? null, number: n };
}

/**
 * Resolve a parsed key to a repo of the space. Without a repo segment, the default repo
 * (or the only repo) is used. Returns null when the key is for another space or an unknown repo.
 */
export function resolveKey(
	parsed: ParsedKey,
	space: { key: string; repos: KeyRepo[]; defaultRepo?: string }
): { repoId: string; number: number } | null {
	if (parsed.spaceKey !== space.key.toUpperCase()) return null;
	if (parsed.repoName) {
		const repo = space.repos.find((r) => r.name.toLowerCase() === parsed.repoName!.toLowerCase());
		return repo ? { repoId: repo.id, number: parsed.number } : null;
	}
	const id = space.defaultRepo ?? (space.repos.length === 1 ? space.repos[0]!.id : undefined);
	return id ? { repoId: id, number: parsed.number } : null;
}

/** Route segment used by `/s/[key]/item/[n]`: `123` or `web-123`. */
export function itemRouteSegment(repoName: string | null, number: number, multiRepo: boolean): string {
	return multiRepo && repoName ? `${repoName}-${number}` : String(number);
}

/** Route segment for a stored item key (`APP-7` gives `7`, `APP-api-7` gives `api-7`), or null. */
export function routeFromKey(key: string): string | null {
	const k = parseKey(key);
	return k ? itemRouteSegment(k.repoName, k.number, !!k.repoName) : null;
}

/**
 * A key short enough for tight spots (backlog rows, cards): in a multi-repo key the repository part keeps its first
 * and last characters around an ellipsis, so the space key, the end of the repo name and the number stay visible
 * (SMK-boardapp-sandbox-2-1 becomes SMK-boa…x-2-1). Short keys, and keys without a repo part, are unchanged.
 */
export function compactKey(key: string, max = 14): string {
	if (key.length <= max) return key;
	const p = parseKey(key);
	if (!p?.repoName) return key;
	const fixed = p.spaceKey.length + String(p.number).length + 3; // two dashes and the ellipsis
	const room = Math.max(2, max - fixed);
	const repo = p.repoName;
	if (repo.length <= room) return key;
	const head = Math.ceil(room / 2);
	const tail = room - head;
	return `${p.spaceKey}-${repo.slice(0, head)}…${tail ? repo.slice(-tail) : ''}-${p.number}`;
}
