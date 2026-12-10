import { describe, expect, it } from 'vitest';
import {
	diffRange,
	headingAt,
	insertBlock,
	insertCodeBlock,
	insertDecision,
	insertDetails,
	insertDivider,
	insertInline,
	insertLink,
	insertMentionTrigger,
	insertPanel,
	insertTable,
	isoDate,
	runAction,
	searchEmoji,
	setHeading,
	shortcutAction,
	tableMarkdown,
	toggleList,
	toggleMark,
	toggleQuote,
	type Sel
} from '../src/lib/item/editorCommands';

/** Build a selection from text with « » marking it, e.g. "a «bc» d". A lone | marks a cursor. */
function sel(marked: string): Sel {
	if (marked.includes('|')) {
		const i = marked.indexOf('|');
		return { text: marked.slice(0, i) + marked.slice(i + 1), start: i, end: i };
	}
	const a = marked.indexOf('«');
	const b = marked.indexOf('»') - 1;
	return { text: marked.replace('«', '').replace('»', ''), start: a, end: b };
}
/** Show a selection with the same markers. */
function show(s: Sel): string {
	if (s.start === s.end) return s.text.slice(0, s.start) + '|' + s.text.slice(s.start);
	return s.text.slice(0, s.start) + '«' + s.text.slice(s.start, s.end) + '»' + s.text.slice(s.end);
}

describe('inline marks', () => {
	it('bold wraps the selection and keeps it selected', () => {
		expect(show(toggleMark(sel('make «this» bold'), 'bold'))).toBe('make **«this»** bold');
	});
	it('bold toggles off when the marks sit just outside or inside the selection', () => {
		expect(show(toggleMark(sel('make **«this»** bold'), 'bold'))).toBe('make «this» bold');
		expect(show(toggleMark(sel('make «**this**» bold'), 'bold'))).toBe('make «this» bold');
	});
	it('keeps surrounding spaces outside the marks', () => {
		expect(show(toggleMark(sel('a« word »b'), 'italic'))).toBe('a _«word»_ b');
	});
	it('with no selection inserts the marks around the cursor', () => {
		expect(show(toggleMark(sel('ab|cd'), 'bold'))).toBe('ab**|**cd');
		expect(show(toggleMark(sel('x|'), 'code'))).toBe('x`|`');
	});
	it('strikethrough and code use their own marks', () => {
		expect(show(toggleMark(sel('«gone»'), 'strike'))).toBe('~~«gone»~~');
		expect(show(toggleMark(sel('run «npm i»'), 'code'))).toBe('run `«npm i»`');
	});
});

describe('headings', () => {
	it('sets a heading on the cursor line and keeps the cursor in the text', () => {
		expect(show(setHeading(sel('one\ntw|o\nthree'), 2))).toBe('one\n## tw|o\nthree');
	});
	it('replaces an existing heading and goes back to normal text with 0', () => {
		expect(show(setHeading(sel('### ti|tle'), 1))).toBe('# ti|tle');
		expect(show(setHeading(sel('## ti|tle'), 0))).toBe('ti|tle');
	});
	it('applies to every selected line', () => {
		expect(show(setHeading(sel('«a\nb»\nc'), 3))).toBe('«### a\n### b»\nc');
	});
	it('reports the level at the cursor', () => {
		expect(headingAt(sel('x\n#### he|ad'))).toBe(4);
		expect(headingAt(sel('pla|in'))).toBe(0);
	});
});

describe('lists', () => {
	it('bullets the selected lines and removes them again', () => {
		const on = toggleList(sel('«a\nb»'), 'bullet');
		expect(show(on)).toBe('«- a\n- b»');
		expect(show(toggleList(on, 'bullet'))).toBe('«a\nb»');
	});
	it('numbers lines in order and converts a bullet list', () => {
		expect(show(toggleList(sel('«- a\n- b\n- c»'), 'number'))).toBe('«1. a\n2. b\n3. c»');
	});
	it('makes task items and keeps indentation', () => {
		expect(show(toggleList(sel('«  a\n  b»'), 'task'))).toBe('«  - [ ] a\n  - [ ] b»');
	});
	it('a task list is not mistaken for a bullet list', () => {
		expect(show(toggleList(sel('«- [ ] a»'), 'bullet'))).toBe('«- a»');
	});
	it('on the cursor line moves the cursor with the text', () => {
		expect(show(toggleList(sel('it|em'), 'bullet'))).toBe('- it|em');
	});
	it('skips blank lines inside a multi-line selection', () => {
		expect(show(toggleList(sel('«a\n\nb»'), 'number'))).toBe('«1. a\n\n2. b»');
	});
});

describe('quote', () => {
	it('quotes and unquotes the selected lines', () => {
		const q = toggleQuote(sel('«a\nb»'));
		expect(show(q)).toBe('«> a\n> b»');
		expect(show(toggleQuote(q))).toBe('«a\nb»');
	});
});

describe('link', () => {
	it('uses the selected text as the label and selects the url placeholder', () => {
		expect(show(insertLink(sel('see «docs» here')))).toBe('see [docs](«url») here');
	});
	it('uses a selected URL as the target and selects the label', () => {
		expect(show(insertLink(sel('«https://example.com»')))).toBe('[«link»](https://example.com)');
	});
	it('with no selection inserts a link with the label selected', () => {
		expect(show(insertLink(sel('|')))).toBe('[«link text»](url)');
	});
	it('with a given url puts the cursor after the link', () => {
		expect(show(insertLink(sel('«go»'), 'https://a.b'))).toBe('[go](https://a.b)|');
	});
});

describe('blocks', () => {
	it('insertBlock puts a block on its own lines with blank lines around it', () => {
		expect(show(insertBlock(sel('para|'), '---'))).toBe('para\n\n---|\n');
		expect(show(insertBlock(sel('a|\n\nb'), 'X'))).toBe('a\n\nX|\n\nb');
		expect(show(insertBlock(sel('|'), 'X'))).toBe('X|\n');
	});
	it('a table has a header row and selects the first header', () => {
		expect(tableMarkdown(2, 2)).toBe('| Header 1 | Header 2 |\n| --- | --- |\n|     |     |');
		expect(show(insertTable(sel('|'), 2, 2))).toBe('| «Header 1» | Header 2 |\n| --- | --- |\n|     |     |\n');
	});
	it('code block fences the selection', () => {
		expect(show(insertCodeBlock(sel('«let a = 1»')))).toBe('```\n«let a = 1»\n```\n');
		expect(show(insertCodeBlock(sel('|')))).toBe('```\n|\n```\n');
	});
	it('divider goes after the selection', () => {
		expect(insertDivider(sel('«one»')).text).toBe('one\n\n---\n');
	});
	it('details wraps the selection in a collapsible section and selects the summary', () => {
		expect(show(insertDetails(sel('«long log»')))).toBe('<details>\n<summary>«Details»</summary>\n\nlong log\n\n</details>\n');
		expect(show(insertDetails(sel('|')))).toBe('<details>\n<summary>Details</summary>\n\n|\n\n</details>\n');
	});
	it('panels are GitHub alert quotes', () => {
		expect(show(insertPanel(sel('|'), 'info'))).toBe('> [!NOTE]\n> |\n');
		expect(show(insertPanel(sel('«a\nb»'), 'warning'))).toBe('> [!WARNING]\n> «a\n> b»\n');
		expect(insertPanel(sel('|'), 'success').text).toContain('[!TIP]');
		expect(insertPanel(sel('|'), 'error').text).toContain('[!CAUTION]');
	});
	it('a decision is a quote with a bold lead', () => {
		expect(show(insertDecision(sel('|')))).toBe('> **Decision:** |\n');
	});
});

describe('inline inserts', () => {
	it('inserts text over the selection', () => {
		expect(show(insertInline(sel('a «b» c'), 'APP-4'))).toBe('a APP-4| c');
	});
	it('the mention trigger adds a space before @ when needed', () => {
		expect(show(insertMentionTrigger(sel('hi|')))).toBe('hi @|');
		expect(show(insertMentionTrigger(sel('hi |')))).toBe('hi @|');
	});
	it('isoDate is YYYY-MM-DD', () => {
		expect(isoDate(new Date(2026, 0, 5))).toBe('2026-01-05');
	});
	it('searches emoji by word start', () => {
		expect(searchEmoji('rock').map((x) => x.e)).toEqual(['🚀']);
		expect(searchEmoji('').length).toBeGreaterThan(20);
	});
});

describe('shortcuts', () => {
	const k = (key: string, code: string, mods: Partial<{ meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }> = {}) => ({
		key,
		code,
		metaKey: !!mods.meta,
		ctrlKey: mods.ctrl ?? !mods.meta,
		altKey: !!mods.alt,
		shiftKey: !!mods.shift
	});
	it('maps the formatting shortcuts', () => {
		expect(shortcutAction(k('b', 'KeyB'))).toEqual({ kind: 'mark', mark: 'bold' });
		expect(shortcutAction(k('i', 'KeyI', { meta: true }))).toEqual({ kind: 'mark', mark: 'italic' });
		expect(shortcutAction(k('k', 'KeyK'))).toEqual({ kind: 'link' });
		expect(shortcutAction(k('&', 'Digit7', { shift: true }))).toEqual({ kind: 'list', list: 'number' });
		expect(shortcutAction(k('*', 'Digit8', { shift: true }))).toEqual({ kind: 'list', list: 'bullet' });
		expect(shortcutAction(k('X', 'KeyX', { shift: true }))).toEqual({ kind: 'mark', mark: 'strike' });
	});
	it('maps Ctrl/Cmd+Alt+0..6 to text styles by key code', () => {
		expect(shortcutAction(k('¡', 'Digit1', { meta: true, alt: true }))).toEqual({ kind: 'heading', level: 1 });
		expect(shortcutAction(k('0', 'Digit0', { alt: true }))).toEqual({ kind: 'heading', level: 0 });
		expect(shortcutAction(k('7', 'Digit7', { alt: true }))).toBeNull();
	});
	it('ignores keys without Ctrl or Cmd', () => {
		expect(shortcutAction({ key: 'b', code: 'KeyB', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })).toBeNull();
	});
	it('runAction applies the mapped command', () => {
		expect(show(runAction(sel('«x»'), { kind: 'mark', mark: 'bold' }))).toBe('**«x»**');
		expect(show(runAction(sel('t|'), { kind: 'heading', level: 2 }))).toBe('## t|');
	});
});

describe('diffRange', () => {
	it('finds the smallest changed range', () => {
		expect(diffRange('make this bold', 'make **this** bold')).toEqual({ from: 5, to: 9, insert: '**this**' });
		expect(diffRange('abc', 'abc')).toEqual({ from: 3, to: 3, insert: '' });
		expect(diffRange('aXc', 'ac')).toEqual({ from: 1, to: 2, insert: '' });
	});
});
