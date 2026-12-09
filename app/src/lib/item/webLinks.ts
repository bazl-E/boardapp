/**
 * Web links live in the issue body as a Markdown list between two hidden markers, so they also read well on GitHub:
 *
 *   <!-- boardapp:links -->
 *   **Web links**
 *   - [Title](https://example.com)
 *   <!-- /boardapp:links -->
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

/** The body with its web links block replaced by `links` (removed when empty). */
export function withWebLinks(body: string, links: WebLink[]): string {
	const base = stripWebLinks(body);
	if (!links.length) return base;
	const list = links.map((l) => `- [${(l.title || l.url).replace(/[[\]]/g, '\\$&')}](${l.url})`).join('\n');
	return `${base}${base ? '\n\n' : ''}${START}\n**Web links**\n${list}\n${END}`;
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
