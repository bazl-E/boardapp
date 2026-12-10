// Comment replies (row 92), reply starters (row 93) and suggested mentions (row 94).
// GitHub has no threads: a reply is a normal comment whose body starts with a hidden marker naming the parent,
// then a quote of a short part of the parent. The quote and the mention also read well on github.com.
//
//   <!-- boardapp:reply IC_kwDO123 -->
//   > First words of the parent comment…
//
//   @alex-dev Sounds good, I will take it.
import type { ActivityOrder } from './history';

const MARK = /^\s*<!-- boardapp:reply (\S+) -->\s*\n?/;
const MAX_QUOTE = 100;

/** The parent comment id of a reply, or null. */
export function replyTarget(body: string): string | null {
	return MARK.exec(body)?.[1] ?? null;
}

/** The body without the reply marker and the quote under it (what the person wrote). */
export function replyText(body: string): string {
	if (!MARK.test(body)) return body;
	const rest = body.replace(MARK, '');
	return rest.replace(/^(>[^\n]*\n)+\n?/, '');
}

/** A one-line excerpt of a comment for the quote: Markdown marks, links and mentions of other replies dropped. */
export function excerpt(body: string, max = MAX_QUOTE): string {
	const text = replyText(body)
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[*_~`#>]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	if (text.length <= max) return text;
	const cut = text.slice(0, max);
	const sp = cut.lastIndexOf(' ');
	return `${(sp > max / 2 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

/** The text a reply box starts with: a mention of the parent's author (none for a deleted account). */
export function replyStart(parent: { author: { login: string } | null }, me: string): string {
	const who = parent.author?.login;
	return who && who !== me ? `@${who} ` : '';
}

/** The full reply body: marker, quote of the parent, blank line, what the person wrote. */
export function replyBody(parent: { id: string; body: string }, text: string): string {
	const q = excerpt(parent.body);
	return `<!-- boardapp:reply ${parent.id} -->\n${q ? `> ${q}\n\n` : ''}${text.trim()}`;
}

export interface Thread<T> {
	comment: T;
	replies: T[];
}

/**
 * Comments as threads: top-level comments in the chosen order, each with its replies oldest first. A reply to a
 * reply joins its root's thread (one level of indent); a reply whose parent is gone shows as a top-level comment.
 */
export function threads<T extends { id: string; body: string; createdAt: string }>(list: T[], order: ActivityOrder): Thread<T>[] {
	const byId = new Map(list.map((c) => [c.id, c]));
	const rootOf = (c: T): T => {
		let cur = c;
		const seen = new Set<string>();
		for (;;) {
			const p = replyTarget(cur.body);
			const parent = p ? byId.get(p) : undefined;
			if (!parent || seen.has(parent.id) || parent.id === cur.id) return cur;
			seen.add(cur.id);
			cur = parent;
		}
	};
	const out = new Map<string, Thread<T>>();
	const asc = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	for (const c of asc) {
		const root = rootOf(c);
		if (root.id === c.id) out.set(c.id, { comment: c, replies: out.get(c.id)?.replies ?? [] });
		else {
			const t = out.get(root.id) ?? { comment: root, replies: [] };
			t.replies.push(c);
			out.set(root.id, t);
		}
	}
	const all = [...out.values()];
	return order === 'oldest' ? all : all.reverse();
}

/* ---------- starters and suggested mentions ---------- */

/** Short replies offered as chips under an empty comment box. */
export const STARTERS = ['Looks good to me.', 'I can pick this up.', 'Any update on this?', 'Could you add more detail?'] as const;

/**
 * People the comment box suggests mentioning: the first assignee and the reporter, without the viewer and
 * without anyone the draft already mentions. At most two.
 */
export function mentionSuggestions(item: { assignees: { login: string }[]; author?: { login: string } | null }, me: string, draft: string): string[] {
	const out: string[] = [];
	for (const login of [item.assignees[0]?.login, item.author?.login]) {
		if (!login || login === me || out.includes(login)) continue;
		if (new RegExp(`(^|[^\\w-])@${login.replace(/[-]/g, '\\-')}(?![\\w-])`, 'i').test(draft)) continue;
		out.push(login);
	}
	return out.slice(0, 2);
}

/** The draft with `@login ` put in front (a mention chip), keeping what was typed. */
export function withMention(draft: string, login: string): string {
	const t = draft.replace(/^\s+/, '');
	return `@${login} ${t}`;
}
