import { describe, expect, it } from 'vitest';
import { CoverMapFull, coverFor, decodeCover, encodeCover, hasCoverMarker, MAX_COVERS, setCoverEntry, stripCover } from '../src/cover';
import { CoverChoiceSchema } from '../src/api';
import { SpaceConfig } from '../src/domain';

const FILE = '0f8e1a2b-shot.png';

describe('card covers in the space settings', () => {
	it('encodes compactly and decodes back', () => {
		expect(encodeCover({ kind: 'image', id: FILE })).toBe(`i:${FILE}`);
		expect(encodeCover({ kind: 'color', color: 'teal' })).toBe('teal');
		expect(encodeCover({ kind: 'color', color: 'ocean' })).toBe('ocean');
		expect(encodeCover({ kind: 'none' })).toBe('-');
		for (const c of [{ kind: 'image', id: FILE }, { kind: 'color', color: 'dusk' }, { kind: 'none' }] as const) expect(decodeCover(encodeCover(c))).toEqual(c);
	});

	it('refuses bad values', () => {
		expect(decodeCover('')).toBeNull();
		expect(decodeCover(undefined)).toBeNull();
		expect(decodeCover('hotpink')).toBeNull();
		expect(decodeCover('i:')).toBeNull();
		expect(decodeCover('i:../../x y')).toBeNull();
		expect(() => encodeCover({ kind: 'image', id: 'a --> <script>' })).toThrow();
		expect(CoverChoiceSchema.safeParse({ kind: 'image', id: '../x' }).success).toBe(false);
	});

	it('sets, changes and removes one entry, keeping the others', () => {
		let m = setCoverEntry(undefined, 'I_1', { kind: 'color', color: 'blue' });
		m = setCoverEntry(m, 'I_2', { kind: 'none' });
		m = setCoverEntry(m, 'I_1', { kind: 'image', id: FILE });
		expect(m).toEqual({ I_1: `i:${FILE}`, I_2: '-' });
		expect(coverFor(m, 'I_1')).toEqual({ kind: 'image', id: FILE });
		expect(coverFor(m, 'I_3')).toBeNull();
		expect(setCoverEntry(m, 'I_1', null)).toEqual({ I_2: '-' });
	});

	it('drops entries of items that left the space and invalid values', () => {
		const m = setCoverEntry({ I_1: 'blue', I_gone: 'red', I_bad: 'hotpink!' }, 'I_2', { kind: 'color', color: 'dawn' }, (id) => id === 'I_gone');
		expect(m).toEqual({ I_1: 'blue', I_2: 'dawn' });
	});

	it('refuses a new entry in a full map, but a change or a removal still works', () => {
		const full = Object.fromEntries(Array.from({ length: MAX_COVERS }, (_, i) => [`I_${i}`, 'blue']));
		expect(() => setCoverEntry(full, 'I_new', { kind: 'none' })).toThrow(CoverMapFull);
		expect(setCoverEntry(full, 'I_3', { kind: 'color', color: 'red' }).I_3).toBe('red');
		expect(Object.keys(setCoverEntry(full, 'I_3', null))).toHaveLength(MAX_COVERS - 1);
		// A pruned slot makes room.
		expect(setCoverEntry(full, 'I_new', { kind: 'none' }, (id) => id === 'I_0').I_new).toBe('-');
	});

	it('the settings schema checks values and the cap', () => {
		const shape = SpaceConfig.shape.covers;
		expect(shape.safeParse({ I_1: 'blue', I_2: `i:${FILE}`, I_3: '-' }).success).toBe(true);
		expect(shape.safeParse({ I_1: 'i:a b' }).success).toBe(false);
		const over = Object.fromEntries(Array.from({ length: MAX_COVERS + 1 }, (_, i) => [`I_${i}`, 'blue']));
		expect(shape.safeParse(over).success).toBe(false);
	});

	it('old body markers are only stripped, never read', () => {
		expect(hasCoverMarker('A\n\n<!-- boardapp:cover none -->')).toBe(true);
		expect(hasCoverMarker('plain')).toBe(false);
		expect(stripCover('A\n\n<!-- boardapp:cover color teal -->\n\nB')).toBe('A\n\nB');
		expect(stripCover('Untouched\n')).toBe('Untouched\n');
	});
});
