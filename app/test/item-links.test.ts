import { describe, expect, it } from 'vitest';
import { chipHtml, parseSmartUrl } from '../src/lib/item/smartLinks';
import { parseWebLinks, stripWebLinks, validUrl, withWebLinks } from '../src/lib/item/webLinks';
import { shareComment } from '../src/lib/item/shareText';

describe('web links', () => {
	it('round-trips links through the body, keeping the description', () => {
		const body = withWebLinks('Some text', [
			{ title: 'Spec [v2]', url: 'https://example.com/spec' },
			{ title: '', url: 'https://example.com/b' }
		]);
		expect(body.startsWith('Some text\n\n<!-- boardapp:links -->')).toBe(true);
		expect(parseWebLinks(body)).toEqual([
			{ title: 'Spec [v2]', url: 'https://example.com/spec' },
			{ title: 'https://example.com/b', url: 'https://example.com/b' }
		]);
		expect(stripWebLinks(body)).toBe('Some text');
		expect(withWebLinks(body, [])).toBe('Some text');
		expect(parseWebLinks(withWebLinks(body, [{ title: 'Only', url: 'https://x.dev' }]))).toEqual([{ title: 'Only', url: 'https://x.dev' }]);
	});
	it('accepts only http(s) URLs', () => {
		expect(validUrl('https://a.b/c')).toBe(true);
		expect(validUrl('javascript:alert(1)')).toBe(false);
		expect(validUrl('not a url')).toBe(false);
	});
});

describe('share comment', () => {
	it('mentions the person and adds the message', () => {
		expect(shareComment('@ann', '  Look  ')).toBe('@ann shared this work item with you.\n\nLook');
		expect(shareComment('bob', '')).toBe('@bob shared this work item with you.');
	});
});

describe('smart links', () => {
	it('recognises GitHub issues and pull requests and our browse URLs', () => {
		expect(parseSmartUrl('https://github.com/acme/web/issues/12')).toEqual({ kind: 'issue', repo: 'acme/web', number: 12 });
		expect(parseSmartUrl('https://github.com/acme/web/pull/7#discussion')).toEqual({ kind: 'pull', repo: 'acme/web', number: 7 });
		expect(parseSmartUrl('https://app.example/browse/APP-9', 'https://app.example')).toEqual({ kind: 'key', key: 'APP-9' });
		expect(parseSmartUrl('/browse/APP-web-3')).toEqual({ kind: 'key', key: 'APP-web-3' });
		expect(parseSmartUrl('https://github.com/acme/web/blob/main/x.ts')).toBeNull();
	});
	it('chips show key, title and state, escaped', () => {
		const h = chipHtml({ kind: 'key', key: 'APP-9' }, { key: 'APP-9', title: '<b>x</b>', state: 'CLOSED' });
		expect(h).toContain('APP-9');
		expect(h).toContain('&lt;b&gt;x&lt;/b&gt;');
		expect(h).toContain('data-state="done"');
		expect(chipHtml({ kind: 'pull', repo: 'o/r', number: 3 }, null)).toContain('o/r#3');
	});
});
