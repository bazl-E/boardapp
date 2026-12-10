import { describe, expect, it } from 'vitest';
import { compactKey } from '../src/keys';

describe('compactKey', () => {
	it('leaves short keys and single-repo keys alone', () => {
		expect(compactKey('SMK-12')).toBe('SMK-12');
		expect(compactKey('APP-web-12')).toBe('APP-web-12');
		expect(compactKey('LONGSPACE1-123456')).toBe('LONGSPACE1-123456');
	});

	it('shortens the repo part in the middle and keeps the space key, the repo end and the number', () => {
		const a = compactKey('SMK-boardapp-sandbox-3');
		const b = compactKey('SMK-boardapp-sandbox-2-1');
		expect(a).toBe('SMK-boar…box-3');
		expect(b).toBe('SMK-boar…x-2-1');
		expect(a.length).toBeLessThanOrEqual(14);
		// Keys of two similar repos stay different.
		expect(compactKey('SMK-boardapp-sandbox-1')).not.toBe(compactKey('SMK-boardapp-sandbox-2-1'));
	});

	it('honours a custom width', () => {
		expect(compactKey('SMK-vpn_connection_detector-7', 20)).toBe('SMK-vpn_con…tector-7');
	});
});
