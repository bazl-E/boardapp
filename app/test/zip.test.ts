import { describe, expect, it } from 'vitest';
import { crc32, uniqueNames, zipStore } from '../src/lib/attachments/zip';

describe('zip', () => {
	it('crc32 matches the standard check value', () => {
		expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
	});
	it('renames repeated names', () => {
		expect(uniqueNames(['a.png', 'A.png', 'b', 'b'])).toEqual(['a.png', 'A (2).png', 'b', 'b (2)']);
	});
	it('writes local headers, data, the central directory and the end record', () => {
		const data = new TextEncoder().encode('hello');
		const z = zipStore([{ name: 'x.txt', data }, { name: 'x.txt', data }]);
		const v = new DataView(z.buffer);
		expect(v.getUint32(0, true)).toBe(0x04034b50);
		expect(new TextDecoder().decode(z.slice(30, 35))).toBe('x.txt');
		expect(new TextDecoder().decode(z.slice(35, 40))).toBe('hello');
		const end = z.length - 22;
		expect(v.getUint32(end, true)).toBe(0x06054b50);
		expect(v.getUint16(end + 10, true)).toBe(2);
		const cdOffset = v.getUint32(end + 16, true);
		expect(v.getUint32(cdOffset, true)).toBe(0x02014b50);
		expect(new TextDecoder().decode(z)).toContain('x (2).txt');
	});
});
