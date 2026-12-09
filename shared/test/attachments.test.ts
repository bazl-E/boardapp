import { describe, expect, it } from 'vitest';
import { buildPath, routes } from '../src/api';
import { Attachment, MAX_FILE_BYTES, MAX_VIDEO_BYTES, limitForName, toAttachment, typeForName, dispositionFor, kindForType } from '../src/attachments';

describe('attachments contract', () => {
	it('has the four attachment routes', () => {
		for (const k of ['POST /items/:iid/attachments', 'GET /items/:iid/attachments', 'DELETE /items/:iid/attachments/:id', 'GET /attachments/:owner/:repo/:n/:file'])
			expect(Object.keys(routes)).toContain(k);
		expect(buildPath('/attachments/:owner/:repo/:n/:file', { owner: 'a', repo: 'b', n: '3', file: 'f.png' })).toBe('/attachments/a/b/3/f.png');
	});

	it('validates stored file names (no traversal)', () => {
		const p = routes['DELETE /items/:iid/attachments/:id'].params;
		expect(p.safeParse({ iid: 'I', id: '0f8fad5b-d9cb-469f-a165-70867728950e-a.png' }).success).toBe(true);
		expect(p.safeParse({ iid: 'I', id: '../a.png' }).success).toBe(false);
		expect(p.safeParse({ iid: 'I', id: 'a.png' }).success).toBe(false);
	});

	it('builds an Attachment that parses with the schema', () => {
		const a = toAttachment('acme', 'web', 7, '0f8fad5b-d9cb-469f-a165-70867728950e-clip.mp4', 10);
		expect(Attachment.parse(a)).toEqual(a);
		expect(a.kind).toBe('video');
		expect(a.markdown).toMatch(/^\[clip\.mp4\]\(https:\/\/github\.com\/acme\/web\/blob\/boardapp-attachments\/items\/7\//);
	});

	it('types, dispositions and limits come from the name', () => {
		expect(typeForName('A.JPG')).toBe('image/jpeg');
		expect(typeForName('x.unknown')).toBe('application/octet-stream');
		expect(dispositionFor('image/png')).toBe('inline');
		expect(dispositionFor('application/pdf')).toBe('attachment');
		expect(kindForType('image/heic')).toBe('file');
		expect(limitForName('a.mp4')).toBe(MAX_VIDEO_BYTES);
		expect(limitForName('a.png')).toBe(MAX_FILE_BYTES);
	});
});
