/**
 * Branch name for a work item: `KEY-123-short-summary`. The summary is lower-cased, reduced to ASCII letters and
 * digits joined by single hyphens, and cut at a word boundary so the whole name stays within `max` characters.
 */
export function branchName(key: string, title: string, max = 60): string {
	const slug = title
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	const room = max - key.length - 1;
	if (!slug || room < 3) return key;
	if (slug.length <= room) return `${key}-${slug}`;
	const cut = slug.slice(0, room);
	const lastDash = cut.lastIndexOf('-');
	return `${key}-${lastDash > 2 ? cut.slice(0, lastDash) : cut.replace(/-+$/, '')}`;
}
