// Pure Markdown transforms for the editor toolbar, menus and shortcuts.
//
// Every command takes the textarea's text and selection and returns the new text and selection, so the
// editor can apply the change (keeping the browser's undo history) and tests can check each command on its own.
// GitHub stores Markdown, so everything here writes plain Markdown (or the small HTML GitHub keeps, like <details>).
// Text colour is left out on purpose: GitHub strips colour styles from issue bodies.

export interface Sel {
	text: string;
	start: number;
	end: number;
}

const clampSel = (s: Sel): Sel => {
	const start = Math.max(0, Math.min(s.start, s.text.length));
	const end = Math.max(start, Math.min(s.end, s.text.length));
	return { text: s.text, start, end };
};

/** Replace the selection with `insert`, then select [selStart, selEnd] relative to the start of the insert. */
function replaceSel(s: Sel, insert: string, selStart = insert.length, selEnd = selStart): Sel {
	const t = s.text.slice(0, s.start) + insert + s.text.slice(s.end);
	return { text: t, start: s.start + selStart, end: s.start + selEnd };
}

/* ---------- inline marks ---------- */

export type Mark = 'bold' | 'italic' | 'strike' | 'code';
export const MARKS: Record<Mark, string> = { bold: '**', italic: '_', strike: '~~', code: '`' };

/**
 * Wrap the selection in a mark, or unwrap it when it is already wrapped (inside or just outside the selection).
 * With no selection the markers go in with the cursor between them.
 */
export function toggleMark(sel: Sel, mark: Mark): Sel {
	const s = clampSel(sel);
	const m = MARKS[mark];
	const inner = s.text.slice(s.start, s.end);
	// Selection includes the markers: **text**
	if (inner.length >= 2 * m.length && inner.startsWith(m) && inner.endsWith(m)) {
		const bare = inner.slice(m.length, inner.length - m.length);
		return replaceSel(s, bare, 0, bare.length);
	}
	// Markers sit just outside the selection: **[text]**
	const before = s.text.slice(Math.max(0, s.start - m.length), s.start);
	const after = s.text.slice(s.end, s.end + m.length);
	if (before === m && after === m && !(s.start === s.end)) {
		const t = s.text.slice(0, s.start - m.length) + inner + s.text.slice(s.end + m.length);
		return { text: t, start: s.start - m.length, end: s.end - m.length };
	}
	// Keep surrounding spaces outside the marks: "**word** " not "**word **".
	const lead = /^\s*/.exec(inner)![0].length;
	const trail = /\s*$/.exec(inner.slice(lead))![0].length;
	const core = inner.slice(lead, inner.length - trail);
	if (!core) return replaceSel(s, inner + m + m, inner.length + m.length);
	const out = inner.slice(0, lead) + m + core + m + inner.slice(inner.length - trail);
	return replaceSel(s, out, lead + m.length, lead + m.length + core.length);
}

/* ---------- line helpers ---------- */

/** Expand the selection to whole lines. */
function lineRange(s: Sel): { a: number; b: number } {
	const a = s.text.lastIndexOf('\n', s.start - 1) + 1;
	// A selection that ends right after a newline does not include the next line.
	const endAt = s.end > s.start && s.text[s.end - 1] === '\n' ? s.end - 1 : s.end;
	let b = s.text.indexOf('\n', endAt);
	if (b < 0) b = s.text.length;
	return { a, b };
}

/** Apply `fn` to every selected line; the selection then covers the changed lines (or keeps the cursor on one line). */
function mapLines(sel: Sel, fn: (lines: string[]) => string[]): Sel {
	const s = clampSel(sel);
	const { a, b } = lineRange(s);
	const oldLines = s.text.slice(a, b).split('\n');
	const newLines = fn(oldLines);
	const block = newLines.join('\n');
	const text = s.text.slice(0, a) + block + s.text.slice(b);
	if (oldLines.length === 1 && s.start === s.end) {
		// Keep the cursor at the same place in the line's own text.
		const delta = newLines[0]!.length - oldLines[0]!.length;
		const pos = Math.max(a, Math.min(a + newLines[0]!.length, s.start + delta));
		return { text, start: pos, end: pos };
	}
	return { text, start: a, end: a + block.length };
}

const HEADING = /^#{1,6}\s+/;

/** Set the selected lines to a heading level (1 to 6), or back to normal text with 0. */
export function setHeading(sel: Sel, level: number): Sel {
	const n = Math.max(0, Math.min(6, Math.floor(level)));
	return mapLines(sel, (lines) => lines.map((l) => (n ? '#'.repeat(n) + ' ' : '') + l.replace(HEADING, '')));
}

/** The heading level of the line holding the cursor (0 for normal text). */
export function headingAt(sel: Sel): number {
	const s = clampSel(sel);
	const { a } = lineRange(s);
	const line = s.text.slice(a, s.text.indexOf('\n', a) < 0 ? undefined : s.text.indexOf('\n', a));
	const m = /^(#{1,6})\s/.exec(line);
	return m ? m[1]!.length : 0;
}

export type ListKind = 'bullet' | 'number' | 'task';
const LIST_RE: Record<ListKind, RegExp> = {
	bullet: /^(\s*)[-*+]\s+(?!\[[ xX]\]\s)/,
	number: /^(\s*)\d+[.)]\s+/,
	task: /^(\s*)[-*+]\s+\[[ xX]\]\s+/
};
const ANY_LIST = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/;

/** Turn the selected lines into a list of the kind, or back to plain lines when they all already are one. */
export function toggleList(sel: Sel, kind: ListKind): Sel {
	return mapLines(sel, (lines) => {
		const content = lines.filter((l) => l.trim());
		const all = content.length > 0 && content.every((l) => LIST_RE[kind].test(l));
		if (all) return lines.map((l) => l.replace(LIST_RE[kind], '$1'));
		let n = 0;
		return lines.map((l) => {
			if (!l.trim() && lines.length > 1) return l;
			const m = ANY_LIST.exec(l);
			const indent = m ? m[1]! : /^\s*/.exec(l)![0];
			const rest = m ? l.slice(m[0].length) : l.slice(indent.length);
			n += 1;
			const prefix = kind === 'bullet' ? '- ' : kind === 'number' ? `${n}. ` : '- [ ] ';
			return indent + prefix + rest;
		});
	});
}

/** Quote the selected lines (`> `), or unquote them when they all already are. */
export function toggleQuote(sel: Sel): Sel {
	return mapLines(sel, (lines) => {
		const all = lines.every((l) => /^>\s?/.test(l) || !l.trim());
		if (all && lines.some((l) => l.trim())) return lines.map((l) => l.replace(/^>\s?/, ''));
		return lines.map((l) => (l.trim() ? `> ${l}` : '>'));
	});
}

/* ---------- links and inline inserts ---------- */

const URL_RE = /^https?:\/\/\S+$/i;

/**
 * Make a link from the selection. Selected text becomes the label with "url" selected to type over;
 * a selected URL becomes the target with the label selected; no selection inserts [text](url).
 */
export function insertLink(sel: Sel, url?: string): Sel {
	const s = clampSel(sel);
	const inner = s.text.slice(s.start, s.end);
	if (URL_RE.test(inner.trim())) {
		const out = `[link](${inner.trim()})`;
		return replaceSel(s, out, 1, 5);
	}
	const label = inner || 'link text';
	const target = url ?? 'url';
	const out = `[${label}](${target})`;
	if (url) return replaceSel(s, out);
	if (!inner) return replaceSel(s, out, 1, 1 + label.length);
	return replaceSel(s, out, label.length + 3, label.length + 3 + target.length);
}

/** Insert inline text at the cursor (replacing the selection), with the cursor after it. */
export function insertInline(sel: Sel, text: string): Sel {
	return replaceSel(clampSel(sel), text);
}

/* ---------- blocks ---------- */

/**
 * Insert a block on its own lines with a blank line around it, replacing the selection.
 * `cursor` is an offset into `block` (default: its end); `selLen` selects that many characters from there.
 */
export function insertBlock(sel: Sel, block: string, cursor = block.length, selLen = 0): Sel {
	const s = clampSel(sel);
	const before = s.text.slice(0, s.start);
	const after = s.text.slice(s.end);
	const pre = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
	const post = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
	const ins = pre + block + post;
	return replaceSel(s, ins, pre.length + cursor, pre.length + cursor + selLen);
}

/** A Markdown table with a header row; the first header cell is selected to type over. */
export function tableMarkdown(rows = 3, cols = 3): string {
	const c = Math.max(1, Math.min(10, cols));
	const r = Math.max(1, Math.min(20, rows));
	const head = '| ' + Array.from({ length: c }, (_, i) => `Header ${i + 1}`).join(' | ') + ' |';
	const sep = '| ' + Array.from({ length: c }, () => '---').join(' | ') + ' |';
	const body = Array.from({ length: r - 1 }, () => '| ' + Array.from({ length: c }, () => '   ').join(' | ') + ' |');
	return [head, sep, ...body].join('\n');
}

export function insertTable(sel: Sel, rows = 3, cols = 3): Sel {
	return insertBlock(sel, tableMarkdown(rows, cols), 2, 'Header 1'.length);
}

/** Fence the selection as a code block (or insert an empty one with the cursor inside). */
export function insertCodeBlock(sel: Sel, lang = ''): Sel {
	const s = clampSel(sel);
	const inner = s.text.slice(s.start, s.end).replace(/\n+$/, '');
	const block = '```' + lang + '\n' + inner + '\n```';
	return insertBlock(s, block, 3 + lang.length + 1, inner.length);
}

export function insertDivider(sel: Sel): Sel {
	return insertBlock({ ...sel, start: sel.end }, '---');
}

/** A collapsible section (GitHub keeps <details>); the selection becomes its content. */
export function insertDetails(sel: Sel, summary = 'Details'): Sel {
	const s = clampSel(sel);
	const inner = s.text.slice(s.start, s.end).trim();
	const head = `<details>\n<summary>${summary}</summary>\n\n`;
	const block = head + inner + '\n\n</details>';
	return inner ? insertBlock(s, block, '<details>\n<summary>'.length, summary.length) : insertBlock(s, block, head.length);
}

/** Panels map to GitHub's alert quotes, which GitHub renders with a coloured bar and icon. */
export type PanelKind = 'info' | 'note' | 'success' | 'warning' | 'error';
export const PANEL_ALERT: Record<PanelKind, string> = { info: 'NOTE', note: 'IMPORTANT', success: 'TIP', warning: 'WARNING', error: 'CAUTION' };

export function insertPanel(sel: Sel, kind: PanelKind): Sel {
	const s = clampSel(sel);
	const inner = s.text.slice(s.start, s.end).trim();
	const head = `> [!${PANEL_ALERT[kind]}]\n> `;
	const body = inner ? inner.split('\n').join('\n> ') : '';
	return insertBlock(s, head + body, head.length, body.length);
}

/** A decision: a quote that starts with a bold "Decision" lead. */
export function insertDecision(sel: Sel): Sel {
	const s = clampSel(sel);
	const inner = s.text.slice(s.start, s.end).trim();
	const head = '> **Decision:** ';
	const body = inner ? inner.split('\n').join('\n> ') : '';
	return insertBlock(s, head + body, head.length, body.length);
}

/** Today's date as YYYY-MM-DD in local time. */
export function isoDate(d = new Date()): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Insert `@` (with a space before it when needed) so the mention list opens. */
export function insertMentionTrigger(sel: Sel): Sel {
	const s = clampSel(sel);
	const prev = s.text[s.start - 1];
	return replaceSel(s, prev && !/\s/.test(prev) ? ' @' : '@');
}

/* ---------- shortcuts ---------- */

export type EditorAction =
	| { kind: 'mark'; mark: Mark }
	| { kind: 'heading'; level: number }
	| { kind: 'list'; list: ListKind }
	| { kind: 'link' }
	| { kind: 'quote' }
	| { kind: 'codeBlock' };

/**
 * The editor's keyboard shortcuts (Ctrl on Windows and Linux, Cmd on a Mac):
 * B bold, I italic, Shift+X strikethrough, E inline code, K link, Shift+7 numbered list, Shift+8 bulleted list,
 * Shift+9 task list, Shift+. quote, Alt+Shift+C code block, Alt+0 normal text, Alt+1..6 headings.
 * Uses `code` for digits so Alt and Shift layouts still match.
 */
export function shortcutAction(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): EditorAction | null {
	if (!(e.metaKey || e.ctrlKey)) return null;
	const digit = /^Digit(\d)$/.exec(e.code)?.[1];
	if (e.altKey && !e.shiftKey && digit !== undefined && Number(digit) <= 6) return { kind: 'heading', level: Number(digit) };
	if (e.altKey && e.shiftKey && e.code === 'KeyC') return { kind: 'codeBlock' };
	if (e.altKey) return null;
	const k = e.key.toLowerCase();
	if (e.shiftKey) {
		if (digit === '7') return { kind: 'list', list: 'number' };
		if (digit === '8') return { kind: 'list', list: 'bullet' };
		if (digit === '9') return { kind: 'list', list: 'task' };
		if (e.code === 'KeyX') return { kind: 'mark', mark: 'strike' };
		if (e.code === 'Period') return { kind: 'quote' };
		return null;
	}
	if (k === 'b') return { kind: 'mark', mark: 'bold' };
	if (k === 'i') return { kind: 'mark', mark: 'italic' };
	if (k === 'e') return { kind: 'mark', mark: 'code' };
	if (k === 'k') return { kind: 'link' };
	return null;
}

export function runAction(sel: Sel, a: EditorAction): Sel {
	switch (a.kind) {
		case 'mark':
			return toggleMark(sel, a.mark);
		case 'heading':
			return setHeading(sel, a.level);
		case 'list':
			return toggleList(sel, a.list);
		case 'link':
			return insertLink(sel);
		case 'quote':
			return toggleQuote(sel);
		case 'codeBlock':
			return insertCodeBlock(sel);
	}
}

/** The smallest changed range between two texts, so the editor can replace only that part (keeps undo tidy). */
export function diffRange(a: string, b: string): { from: number; to: number; insert: string } {
	let p = 0;
	const max = Math.min(a.length, b.length);
	while (p < max && a[p] === b[p]) p++;
	let q = 0;
	while (q < max - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
	return { from: p, to: a.length - q, insert: b.slice(p, b.length - q) };
}

/* ---------- emoji ---------- */

/** A small built-in emoji set with search names (inserted as Unicode, which GitHub keeps). */
export const EMOJI: { e: string; n: string }[] = [
	{ e: '👍', n: 'thumbs up yes' },
	{ e: '👎', n: 'thumbs down no' },
	{ e: '😀', n: 'smile happy grin' },
	{ e: '😂', n: 'laugh joy tears' },
	{ e: '🙂', n: 'slight smile' },
	{ e: '😉', n: 'wink' },
	{ e: '😍', n: 'love heart eyes' },
	{ e: '🤔', n: 'thinking hmm' },
	{ e: '😅', n: 'sweat smile phew' },
	{ e: '😢', n: 'sad cry' },
	{ e: '😮', n: 'surprised wow' },
	{ e: '🙏', n: 'thanks please pray' },
	{ e: '👏', n: 'clap applause' },
	{ e: '🙌', n: 'hooray raised hands' },
	{ e: '👀', n: 'eyes look' },
	{ e: '💡', n: 'idea bulb' },
	{ e: '✅', n: 'check done yes' },
	{ e: '❌', n: 'cross no wrong' },
	{ e: '⚠️', n: 'warning caution' },
	{ e: '❗', n: 'exclamation important' },
	{ e: '❓', n: 'question' },
	{ e: '🔥', n: 'fire hot' },
	{ e: '🚀', n: 'rocket launch ship' },
	{ e: '🎉', n: 'party tada celebrate' },
	{ e: '⭐', n: 'star' },
	{ e: '❤️', n: 'heart love' },
	{ e: '🐛', n: 'bug' },
	{ e: '🔧', n: 'wrench fix tool' },
	{ e: '🔒', n: 'lock security' },
	{ e: '📌', n: 'pin' },
	{ e: '📝', n: 'memo note write' },
	{ e: '📅', n: 'calendar date' },
	{ e: '⏰', n: 'alarm clock time' },
	{ e: '🚧', n: 'construction wip' },
	{ e: '🛑', n: 'stop' },
	{ e: '➕', n: 'plus add' },
	{ e: '➖', n: 'minus remove' },
	{ e: '➡️', n: 'right arrow next' },
	{ e: '💬', n: 'speech comment' },
	{ e: '📎', n: 'paperclip attachment' }
];

export function searchEmoji(q: string): { e: string; n: string }[] {
	const s = q.trim().toLowerCase();
	if (!s) return EMOJI;
	return EMOJI.filter((x) => x.n.split(' ').some((w) => w.startsWith(s)));
}
