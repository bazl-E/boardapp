import { describe, expect, it } from 'vitest';
import { createRepoId } from '../src/lib/item/createRepo';

const space = { repos: [{ id: 'R_web' }, { id: 'R_api' }, { id: 'R_docs' }], config: { defaultRepo: 'R_api' } };

describe('the repository a new item goes to', () => {
	it('is the space default unless the person picks one', () => {
		expect(createRepoId(space, '', null)).toBe('R_api');
		expect(createRepoId(space, 'R_docs', null)).toBe('R_docs');
	});
	it("follows the parent's repository, and a pick wins over it", () => {
		expect(createRepoId(space, '', 'R_web')).toBe('R_web');
		expect(createRepoId(space, 'R_docs', 'R_web')).toBe('R_docs');
	});
	it('ignores a pick or parent outside the space, and falls back to the first repository without a default', () => {
		expect(createRepoId(space, 'R_other', 'R_elsewhere')).toBe('R_api');
		expect(createRepoId({ ...space, config: { defaultRepo: '' } }, '', null)).toBe('R_web');
		expect(createRepoId({ repos: [], config: { defaultRepo: '' } }, '', null)).toBe('');
	});
});
