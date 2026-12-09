import { describe, expect, it } from 'vitest';
import { compileAst, parse } from '@boardapp/shared/query/index';
import type { Item } from '@boardapp/shared/domain';
import { linksAndVotes, usesLinksOrVotes } from '../src/handlers/live';

const ref = (id: string, n: number) => ({ id, number: n, title: 't', state: 'OPEN' as const, repository: { id: 'R1', nameWithOwner: 'o/r' } });

describe('search: linked and votes', () => {
	it('detects the fields in WHERE and ORDER BY', () => {
		expect(usesLinksOrVotes(parse('linked = APP-2'))).toEqual({ links: true, votes: false });
		expect(usesLinksOrVotes(parse('status = Done ORDER BY votes DESC'))).toEqual({ links: false, votes: true });
		expect(usesLinksOrVotes(parse('status = Done'))).toEqual({ links: false, votes: false });
	});
	it('maps a node to linked keys and +1 votes, and the evaluator uses them', () => {
		const info = linksAndVotes(
			{ reactionGroups: [{ content: 'HEART', reactors: { totalCount: 5 } }, { content: 'THUMBS_UP', reactors: { totalCount: 3 } }], blockedBy: { nodes: [ref('I_2', 2)] }, blocking: { nodes: [] } },
			(r) => `APP-${r.number}`
		);
		expect(info).toEqual({ links: ['APP-2', 'I_2'], votes: 3 });
		const item = { id: 'I_1', key: 'APP-1', title: 'x', labels: [], assignees: [] } as unknown as Item;
		const ctx = { links: () => info.links, votes: () => info.votes };
		expect(compileAst(parse('linked = APP-2'), ctx).filter(item)).toBe(true);
		expect(compileAst(parse('votes > 2'), ctx).filter(item)).toBe(true);
		expect(compileAst(parse('votes > 3'), ctx).filter(item)).toBe(false);
	});
});
