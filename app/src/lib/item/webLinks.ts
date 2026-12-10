/**
 * Web links live in the issue body as a Markdown list between two hidden markers, so they also read well on GitHub:
 *
 *   <!-- boardapp:links -->
 *   **Web links**
 *   - [Title](https://example.com)
 *   <!-- /boardapp:links -->
 *
 * The same block holds the item links GitHub has no type for (clones, causes, duplicates) as hidden marker lines,
 * one per link, on both items (`clones` on one, `is cloned by` on the other). A duplicates link does not close
 * either item (closing as a duplicate is the Resolve menu's job):
 *
 *   <!-- boardapp:rel clones I_kwDO123 APP-12 -->
 */
export interface WebLink {
	title: string;
	url: string;
}

const START = '<!-- boardapp:links -->';
const END = '<!-- /boardapp:links -->';
const BLOCK = /\n*<!-- boardapp:links -->[\s\S]*?<!-- \/boardapp:links -->\n*/;

export function parseWebLinks(body: string): WebLink[] {
	const m = BLOCK.exec(body);
	if (!m) return [];
	const out: WebLink[] = [];
	for (const line of m[0].split('\n')) {
		const l = /^- \[(.*)\]\((\S+?)\)\s*$/.exec(line.trim());
		if (l) out.push({ title: l[1]!.replace(/\\([[\]])/g, '$1'), url: l[2]! });
	}
	return out;
}

/** The body without the web links block (what the description editor shows). */
export function stripWebLinks(body: string): string {
	return body.replace(BLOCK, '\n').replace(/\n+$/, '').replace(/^\n+/, '');
}

/**
 * The body with its links block rebuilt from `links` and `rels` (removed when both are empty).
 * `rels` defaults to the item links already in `body`; pass them when `body` is a stripped description.
 */
export function withWebLinks(body: string, links: WebLink[], rels: RelLink[] = parseRelLinks(body)): string {
	const base = stripWebLinks(body);
	if (!links.length && !rels.length) return base;
	const parts: string[] = [];
	if (links.length) parts.push('**Web links**', ...links.map((l) => `- [${(l.title || l.url).replace(/[[\]]/g, '\\$&')}](${l.url})`));
	parts.push(...rels.map(relLine));
	return `${base}${base ? '\n\n' : ''}${START}\n${parts.join('\n')}\n${END}`;
}

/* ---------- item links GitHub has no type for: clones, causes and duplicates, both directions ---------- */

export type RelKind = 'clones' | 'is cloned by' | 'causes' | 'is caused by' | 'duplicates' | 'is duplicated by';
export const REL_KINDS: RelKind[] = ['clones', 'is cloned by', 'causes', 'is caused by', 'duplicates', 'is duplicated by'];
export interface RelLink {
	kind: RelKind;
	/** Issue node id (stays the same when the key changes). */
	id: string;
	/** Key when the link was made, shown when the item is not loaded. */
	key: string;
}

const REL_RE = /<!-- boardapp:rel (clones|is cloned by|causes|is caused by|duplicates|is duplicated by) (\S+) (\S+) -->/g;
const relLine = (r: RelLink) => `<!-- boardapp:rel ${r.kind} ${r.id} ${r.key} -->`;

export function parseRelLinks(body: string): RelLink[] {
	const m = BLOCK.exec(body);
	if (!m) return [];
	const out: RelLink[] = [];
	for (const x of m[0].matchAll(REL_RE)) {
		const r = { kind: x[1] as RelKind, id: x[2]!, key: x[3]! };
		if (!out.some((o) => o.kind === r.kind && o.id === r.id)) out.push(r);
	}
	return out;
}

const REVERSE: Record<RelKind, RelKind> = {
	clones: 'is cloned by',
	'is cloned by': 'clones',
	causes: 'is caused by',
	'is caused by': 'causes',
	duplicates: 'is duplicated by',
	'is duplicated by': 'duplicates'
};

/** The kind the other item records: clones and is cloned by, causes and is caused by, duplicates and is duplicated by. */
export function reverseKind(k: RelKind): RelKind {
	return REVERSE[k];
}

/** The body with one item link added (no duplicates) or removed, keeping the description and the web links. */
export function withRel(body: string, rel: RelLink, op: 'add' | 'remove'): string {
	const all = parseRelLinks(body);
	const same = (r: RelLink) => r.kind === rel.kind && r.id === rel.id;
	if (op === 'add' && all.some(same)) return body;
	const cur = all.filter((r) => !same(r));
	return withWebLinks(body, parseWebLinks(body), op === 'add' ? [...cur, rel] : cur);
}

/** Only http(s) links are accepted. */
export function validUrl(url: string): boolean {
	try {
		const u = new URL(url);
		return (u.protocol === 'https:' || u.protocol === 'http:') && !/\s/.test(url);
	} catch {
		return false;
	}
}
