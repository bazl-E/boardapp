import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import {
	buildZip,
	checkZipSize,
	entryName,
	itemKeyFromPath,
	shouldDeflate,
	uniqueNames,
	zipFileName,
	ZIP_MAX_BYTES,
	ZIP_WARN_BYTES
} from '../src/lib/attachments/zip/index';

const MB = 1024 * 1024;
const UUID = '0f8e2a4c-1b2d-4c3e-9f00-123456789abc';

describe('zip names', () => {
	it('strips the uuid prefix and path parts', () => {
		expect(entryName(`${UUID}-shot.png`)).toBe('shot.png');
		expect(entryName('dir/sub\\a:b.txt')).toBe('a_b.txt');
		expect(entryName('..')).toBe('file');
	});
	it('makes repeated names unique, ignoring case and skipping taken numbers', () => {
		expect(uniqueNames(['name.png', 'name.png', 'Name.PNG', 'b', 'b'])).toEqual(['name.png', 'name (2).png', 'Name (3).PNG', 'b', 'b (2)']);
		expect(uniqueNames(['a.png', 'a (2).png', 'a.png'])).toEqual(['a.png', 'a (2).png', 'a (3).png']);
	});
	it('names the zip after the item key', () => {
		expect(zipFileName('APP-123')).toBe('APP-123-attachments.zip');
		expect(zipFileName(undefined)).toBe('attachments.zip');
		expect(itemKeyFromPath('/s/APP/item/12')).toBe('APP-12');
		expect(itemKeyFromPath('/s/APP/board')).toBeUndefined();
	});
	it('deflates text and stores media', () => {
		expect(shouldDeflate('notes.txt')).toBe(true);
		expect(shouldDeflate('data.json')).toBe(true);
		expect(shouldDeflate('shot.png', 'image/png')).toBe(false);
		expect(shouldDeflate('clip.mp4', 'video/mp4')).toBe(false);
		expect(shouldDeflate('blob.bin', 'application/octet-stream')).toBe(false);
	});
});

describe('zip size checks', () => {
	it('allows up to 200 MB, warns above, refuses above 1 GB', () => {
		expect(checkZipSize([10 * MB, 20 * MB]).kind).toBe('ok');
		expect(checkZipSize([ZIP_WARN_BYTES]).kind).toBe('ok');
		const warn = checkZipSize([ZIP_WARN_BYTES, 1]);
		expect(warn.kind).toBe('warn');
		expect(warn.kind === 'warn' && warn.message).toContain('200 MB');
		expect(checkZipSize([ZIP_MAX_BYTES]).kind).toBe('warn');
		const refuse = checkZipSize([ZIP_MAX_BYTES, 1]);
		expect(refuse.kind).toBe('refuse');
		expect(refuse.kind === 'refuse' && refuse.message).toContain('1 GB');
	});
});

function fakeFetch(files: Record<string, string | Uint8Array | number>) {
	return async (url: string) => {
		const f = files[url];
		if (typeof f === 'number') return new Response('nope', { status: f });
		if (f === undefined) throw new TypeError('network down');
		return new Response(typeof f === 'string' ? f : (f as BlobPart));
	};
}

describe('buildZip', () => {
	it('holds every file with its original bytes, de-duplicated names and progress', async () => {
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
		const seen: string[] = [];
		const out = await buildZip(
			[
				{ name: `${UUID}-shot.png`, url: '/a', type: 'image/png' },
				{ name: 'notes.txt', url: '/b', type: 'text/plain' },
				{ name: 'shot.png', url: '/c', type: 'image/png' }
			],
			{ fetchFile: fakeFetch({ '/a': png, '/b': 'hello '.repeat(100), '/c': png }), onProgress: (p) => seen.push(`${p.index}/${p.total}`) }
		);
		expect(seen).toEqual(['1/3', '2/3', '3/3']);
		expect(out.failed).toEqual([]);
		const files = unzipSync(new Uint8Array(await out.blob.arrayBuffer()));
		expect(Object.keys(files).sort()).toEqual(['notes.txt', 'shot (2).png', 'shot.png']);
		expect(files['shot.png']).toEqual(png);
		expect(strFromU8(files['notes.txt']!)).toBe('hello '.repeat(100));
	});

	it('skips failed files and lists them in failed-files.txt', async () => {
		const out = await buildZip(
			[
				{ name: 'ok.txt', url: '/ok' },
				{ name: 'gone.png', url: '/404' },
				{ name: 'offline.pdf', url: '/net' }
			],
			{ fetchFile: fakeFetch({ '/ok': 'fine', '/404': 404 }) }
		);
		expect(out.added).toBe(1);
		expect(out.failed.map((f) => f.name)).toEqual(['gone.png', 'offline.pdf']);
		const files = unzipSync(new Uint8Array(await out.blob.arrayBuffer()));
		expect(Object.keys(files).sort()).toEqual(['failed-files.txt', 'ok.txt']);
		const list = strFromU8(files['failed-files.txt']!);
		expect(list).toContain('gone.png: the server answered 404');
		expect(list).toContain('offline.pdf: network down');
	});

	it('never lets a real file take the failed-files.txt name', async () => {
		const out = await buildZip([{ name: 'failed-files.txt', url: '/x' }], { fetchFile: fakeFetch({ '/x': 'mine' }) });
		const files = unzipSync(new Uint8Array(await out.blob.arrayBuffer()));
		expect(Object.keys(files)).toEqual(['failed-files (2).txt']);
	});

	it('stops with an AbortError when cancelled', async () => {
		const ctrl = new AbortController();
		const run = buildZip(
			[
				{ name: 'a.txt', url: '/a' },
				{ name: 'b.txt', url: '/b' }
			],
			{
				signal: ctrl.signal,
				fetchFile: fakeFetch({ '/a': 'a', '/b': 'b' }),
				onProgress: (p) => {
					if (p.index === 2) ctrl.abort();
				}
			}
		);
		await expect(run).rejects.toMatchObject({ name: 'AbortError' });
	});
});
