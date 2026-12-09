import { resolveDate } from './evaluate';
import type { Expr, QueryAst, ValueNode } from './parser';

export interface GitHubSearchOptions {
	/** `owner/name` of the repos to search (from the spaces). */
	repos?: string[];
	now?: Date;
	/** Work types are native issue types (default) or `type:<name>` labels. */
	typeMode?: 'native' | 'label';
}

export interface GitHubSearch {
	/** Query string for GitHub issue search (`/search/issues`). */
	q: string;
	/** True when part of the query could not be expressed in GitHub search: run the evaluator on the results. */
	postFilter: boolean;
	/** Field names that GitHub search could not express. */
	unmapped: string[];
}

const q = (s: string) => (/^[\w.\-:/@]+$/.test(s) ? s : `"${s.replace(/"/g, '')}"`);

function conjuncts(e: Expr | null, out: Expr[] = []): Expr[] {
	if (!e) return out;
	if (e.type === 'and') {
		conjuncts(e.left, out);
		conjuncts(e.right, out);
	} else out.push(e);
	return out;
}

function plain(v: ValueNode | undefined): string | null {
	return v && v.kind === 'value' ? v.text : null;
}

/**
 * Turn the top-level AND parts of a query into GitHub issue search qualifiers. Parts it cannot express
 * (OR groups, Project fields such as status, priority, sprint, points) are left out and `postFilter` is set;
 * the results are a superset, so filtering them with the evaluator gives the exact answer.
 */
export function toGitHubSearch(ast: QueryAst, opts: GitHubSearchOptions = {}): GitHubSearch {
	const now = opts.now ?? new Date();
	const parts: string[] = ['is:issue'];
	const unmapped: string[] = [];
	let exact = true;
	for (const e of conjuncts(ast.where)) {
		const mapped = mapOne(e, opts, now);
		if (mapped === null) {
			exact = false;
			unmapped.push(e.type === 'and' || e.type === 'or' || e.type === 'not' ? e.type.toUpperCase() : e.field.name);
		} else parts.push(...mapped);
	}
	if (ast.orderBy.length) exact = false; // GitHub sorts differently; sort in the browser
	for (const r of opts.repos ?? []) parts.push(`repo:${r}`);
	return { q: parts.join(' '), postFilter: !exact, unmapped: [...new Set(unmapped)] };
}

function mapOne(e: Expr, opts: GitHubSearchOptions, now: Date): string[] | null {
	if (e.type === 'and' || e.type === 'or' || e.type === 'not' || e.type === 'history') return null;
	const f = e.field.name;
	const user = (v: ValueNode | undefined) => (v?.kind === 'func' && v.name === 'currentUser' ? '@me' : plain(v));
	const qual: Record<string, string> = { assignee: 'assignee', reporter: 'author', labels: 'label', fixVersion: 'milestone' };

	if (e.type === 'empty') {
		const no: Record<string, string> = { assignee: 'assignee', labels: 'label', fixVersion: 'milestone' };
		if (no[f]) return [`${e.negated ? '-' : ''}no:${no[f]}`];
		if (f === 'resolution') return [e.negated ? 'is:closed' : 'is:open'];
		return null;
	}

	if (e.type === 'in') {
		if (f === 'labels' && !e.negated) {
			const vals = e.values.map(plain);
			if (vals.some((v) => v === null)) return null;
			return [`label:${vals.map((v) => q(v!)).join(',')}`];
		}
		if (e.values.length === 1) return mapOne({ type: 'cmp', field: e.field, op: e.negated ? '!=' : '=', value: e.values[0]!, start: e.start, end: e.end }, opts, now);
		if (e.negated && (qual[f] || f === 'component')) {
			const out: string[] = [];
			for (const v of e.values) {
				const m = mapOne({ type: 'cmp', field: e.field, op: '!=', value: v, start: e.start, end: e.end }, opts, now);
				if (!m) return null;
				out.push(...m);
			}
			return out;
		}
		return null;
	}

	const { op, value } = e;
	const neg = op === '!=' ? '-' : '';
	if (f === 'text' || f === 'summary') {
		const t = plain(value);
		if (!t || op === '!~') return null;
		const words = t.replace(/\*/g, ' ').trim();
		if (!words) return null;
		return [f === 'summary' ? `${q(words)} in:title` : q(words)];
	}
	if (f === 'description' || f === 'comment') {
		const t = plain(value);
		if (!t || op === '!~') return null;
		const words = t.replace(/\*/g, ' ').trim();
		if (!words) return null;
		return [`${q(words)} in:${f === 'comment' ? 'comments' : 'body'}`];
	}
	if (qual[f] && (op === '=' || op === '!=')) {
		const v = f === 'assignee' || f === 'reporter' ? user(value) : plain(value);
		return v ? [`${neg}${qual[f]}:${q(v)}`] : null;
	}
	if (f === 'component' && (op === '=' || op === '!=')) {
		const v = plain(value);
		return v ? [`${neg}label:${q('component:' + v)}`] : null;
	}
	if (f === 'flagged' && (op === '=' || op === '!=')) {
		const v = plain(value)?.toLowerCase();
		const yes = v === 'true' || v === 'yes' || v === '1';
		return [`${yes !== (op === '!=') ? '' : '-'}label:flagged`];
	}
	if (f === 'type' && (op === '=' || op === '!=')) {
		const v = plain(value);
		if (!v) return null;
		return [opts.typeMode === 'label' ? `${neg}label:${q('type:' + v)}` : `${neg}type:${q(v)}`];
	}
	if (f === 'resolution' && op === '=') {
		const v = plain(value)?.toLowerCase() ?? '';
		if (['done', 'completed', 'fixed'].includes(v)) return ['is:closed', 'reason:completed'];
		if (["won't do", 'wont do', 'not planned', 'wontdo'].includes(v)) return ['is:closed', 'reason:"not planned"'];
		if (v === 'duplicate') return ['is:closed', 'reason:duplicate'];
		return null;
	}
	if ((f === 'created' || f === 'updated' || f === 'resolved') && op !== '~' && op !== '!~' && op !== '!=') {
		const gq = f === 'resolved' ? 'closed' : f;
		try {
			const d = resolveDate(value, now);
			const dateText = d.day ?? new Date(d.ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
			if (op === '=') return d.day ? [`${gq}:${d.day}`] : null;
			return [`${gq}:${op}${dateText}`];
		} catch {
			return null;
		}
	}
	return null;
}
