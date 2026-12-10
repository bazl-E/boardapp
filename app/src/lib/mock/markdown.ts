/** Tiny Markdown to HTML for the mock (the real API asks GitHub). Output is sanitised by the app anyway. */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(s: string): string {
	return esc(s)
		.replace(/`([^`]+)`/g, '<code>$1</code>')
		.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
		.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
		.replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<img src="$2" alt="$1">')
		.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>')
		.replace(/(^|\s)@([a-zA-Z0-9-]+)/g, '$1<a class="user-mention" href="https://github.com/$2">@$2</a>');
}

export function renderMarkdown(text: string): string {
	const out: string[] = [];
	let list: string[] | null = null;
	let para: string[] = [];
	let quote: string[] | null = null;
	const flushQuote = () => {
		if (quote) out.push(`<blockquote><p>${quote.map(inline).join('<br>')}</p></blockquote>`);
		quote = null;
	};
	const flushPara = () => {
		if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
		para = [];
	};
	const flushList = () => {
		if (list) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`);
		list = null;
	};
	// Hidden markers (reply, links, request id) are HTML comments: GitHub drops them, so does the mock.
	for (const raw of text.replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
		const line = raw.trimEnd();
		const q = /^>\s?(.*)$/.exec(line);
		if (q) {
			flushPara();
			flushList();
			(quote ??= []).push(q[1]!);
			continue;
		}
		flushQuote();
		const li = /^\s*[-*]\s+(.*)$/.exec(line);
		const h = /^(#{1,3})\s+(.*)$/.exec(line);
		if (li) {
			flushPara();
			(list ??= []).push(li[1]!);
		} else if (h) {
			flushPara();
			flushList();
			out.push(`<h${h[1]!.length + 2}>${inline(h[2]!)}</h${h[1]!.length + 2}>`);
		} else if (line.trim() === '') {
			flushPara();
			flushList();
		} else {
			flushList();
			para.push(line);
		}
	}
	flushPara();
	flushList();
	flushQuote();
	return out.join('\n');
}
