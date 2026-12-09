import { displayName } from '@boardapp/shared/attachments';

/** The name a file gets inside the zip: the original name without the stored uuid prefix, safe for any OS. */
export function entryName(name: string): string {
	const clean = displayName(name.split(/[\\/]/).pop() ?? name)
		.replace(/[\u0000-\u001f<>:"|?*]/g, '_')
		.trim();
	return clean && clean !== '.' && clean !== '..' ? clean : 'file';
}

/**
 * Unique names inside one archive. A repeated name (compared without case, since Windows and macOS do) gets
 * " (2)", " (3)" before its extension, skipping any number that is already taken by another file.
 */
export function uniqueNames(names: string[]): string[] {
	const taken = new Set(names.map((n) => n.toLowerCase()));
	const used = new Set<string>();
	return names.map((n) => {
		if (!used.has(n.toLowerCase())) {
			used.add(n.toLowerCase());
			return n;
		}
		const dot = n.lastIndexOf('.');
		const base = dot > 0 ? n.slice(0, dot) : n;
		const ext = dot > 0 ? n.slice(dot) : '';
		for (let i = 2; ; i++) {
			const candidate = `${base} (${i})${ext}`;
			const k = candidate.toLowerCase();
			if (!used.has(k) && !taken.has(k)) {
				used.add(k);
				return candidate;
			}
		}
	});
}

/** `APP-123-attachments.zip`; just `attachments.zip` when the key is unknown. */
export function zipFileName(itemKey: string | undefined): string {
	const key = (itemKey ?? '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
	return key ? `${key}-attachments.zip` : 'attachments.zip';
}

const STORED_EXT = /\.(png|jpe?g|gif|webp|avif|heic|bmp|ico|mp4|mov|webm|mkv|avi|m4v|mp3|m4a|aac|ogg|opus|flac|wav|zip|gz|tgz|bz2|xz|7z|rar|zst|pdf|docx|xlsx|pptx|odt|ods|woff2?)$/i;
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|ndjson|xml|svg|html?|css|js|mjs|ts|log|ya?ml|toml|ini|sql|diff|patch|sh|py|rb|go|rs|java|kt|swift|c|h|cpp)$/i;

/**
 * Deflate text-like files; store media and already-compressed formats as they are (compressing them again
 * costs CPU and saves nothing). Unknown types are stored.
 */
export function shouldDeflate(name: string, type?: string): boolean {
	if (STORED_EXT.test(name)) return false;
	if (TEXT_EXT.test(name)) return true;
	if (!type) return false;
	if (/^(image|video|audio)\//.test(type)) return type === 'image/svg+xml';
	return type.startsWith('text/') || /json|xml|javascript|yaml|csv/.test(type);
}
