import { describe, expect, it } from 'vitest';
import { ANY, boxExit, buildDiagram, clampScale, edgePath, fitView, movesText, NODE_H, NODE_W, nudge, zoomAt } from '../src/lib/settings/workflowDiagram';

const statuses = [
	{ id: 'todo', name: 'To Do', category: 'todo' as const },
	{ id: 'prog', name: 'In Progress', category: 'inprogress' as const },
	{ id: 'review', name: 'Review', category: 'inprogress' as const },
	{ id: 'done', name: 'Done', category: 'done' as const }
];

describe('buildDiagram', () => {
	it('lays out one column per category, left to right', () => {
		const d = buildDiagram(statuses, { mode: 'restricted', transitions: [{ from: 'todo', to: 'prog' }], global: [] });
		const at = (id: string) => d.nodes.find((n) => n.id === id)!;
		expect(d.nodes.map((n) => n.id)).toEqual(['todo', 'prog', 'review', 'done']);
		expect(at('todo').x).toBeLessThan(at('prog').x);
		expect(at('prog').x).toBe(at('review').x);
		expect(at('review').y).toBeGreaterThan(at('prog').y);
		expect(at('done').x).toBeGreaterThan(at('prog').x);
		expect(d.edges).toEqual([{ from: 'todo', to: 'prog', kind: 'move', bend: 0 }]);
	});
	it('adds an Any status node for global targets and from-any moves', () => {
		const d = buildDiagram(statuses, { mode: 'restricted', transitions: [{ from: '*', to: 'review' }], global: ['done'] });
		expect(d.nodes[0]).toMatchObject({ id: ANY, name: 'Any status', category: 'any' });
		expect(d.edges.map((e) => [e.from, e.to, e.kind])).toEqual([
			[ANY, 'done', 'any'],
			[ANY, 'review', 'any']
		]);
		expect(d.nodes.find((n) => n.id === 'todo')!.x).toBeGreaterThan(d.nodes[0]!.x);
	});
	it('draws a free workflow as moves from any status to every status', () => {
		const d = buildDiagram(statuses, { mode: 'free', transitions: [{ from: 'todo', to: 'prog' }], global: [] });
		expect(d.edges).toHaveLength(4);
		expect(d.edges.every((e) => e.from === ANY && e.kind === 'any')).toBe(true);
	});
	it('bends two-way arrows and arrows that skip a node in one column; drops unknown statuses and duplicates', () => {
		const three = [...statuses, { id: 'qa', name: 'QA', category: 'inprogress' as const }];
		const d = buildDiagram(three, {
			mode: 'restricted',
			transitions: [
				{ from: 'todo', to: 'prog' },
				{ from: 'prog', to: 'todo' },
				{ from: 'todo', to: 'prog' },
				{ from: 'prog', to: 'qa' },
				{ from: 'gone', to: 'done' },
				{ from: 'done', to: 'done' }
			],
			global: []
		});
		expect(d.edges.map((e) => [e.from, e.to, e.bend])).toEqual([
			['todo', 'prog', 22],
			['prog', 'todo', 22],
			['prog', 'qa', 60]
		]);
	});
	it('uses saved positions', () => {
		const d = buildDiagram(statuses, { mode: 'restricted', transitions: [], global: [] }, { done: { x: 5, y: 600 } });
		expect(d.nodes.find((n) => n.id === 'done')).toMatchObject({ x: 5, y: 600 });
	});
});

describe('geometry', () => {
	it('finds where a line leaves a node', () => {
		const n = { x: 0, y: 0 };
		expect(boxExit(n, 1000, NODE_H / 2)).toEqual({ x: NODE_W, y: NODE_H / 2 });
		expect(boxExit(n, NODE_W / 2, -1000)).toEqual({ x: NODE_W / 2, y: 0 });
		expect(boxExit(n, NODE_W / 2, NODE_H / 2)).toEqual({ x: NODE_W / 2, y: NODE_H / 2 });
	});
	it('draws straight and bent arrows', () => {
		expect(edgePath({ x: 0, y: 0 }, { x: 300, y: 0 }, 0)).toBe(`M${NODE_W},22 L300,22`);
		expect(edgePath({ x: 0, y: 0 }, { x: 300, y: 0 }, 22)).toMatch(/^M[\d.]+,[\d.]+ Q230,44 [\d.]+,[\d.]+$/);
	});
	it('fits, zooms around a point and clamps', () => {
		const nodes = [
			{ x: 40, y: 40 },
			{ x: 840, y: 340 }
		];
		const v = fitView(nodes, 500, 300);
		expect(v.scale).toBeLessThan(1);
		expect(v.tx + 40 * v.scale).toBeGreaterThanOrEqual(23);
		expect(fitView([{ x: 0, y: 0 }], 2000, 2000).scale).toBe(1);
		expect(fitView([], 100, 100)).toEqual({ scale: 1, tx: 0, ty: 0 });
		const z = zoomAt({ scale: 1, tx: 0, ty: 0 }, 2, 100, 100);
		expect(z).toEqual({ scale: 2, tx: -100, ty: -100 });
		expect(clampScale(10)).toBe(2.5);
		expect(clampScale(0.01)).toBe(0.3);
	});
	it('moves a node with the arrow keys', () => {
		expect(nudge({ x: 100, y: 100 }, 'ArrowRight', false)).toEqual({ x: 110, y: 100 });
		expect(nudge({ x: 100, y: 100 }, 'ArrowUp', true)).toEqual({ x: 100, y: 50 });
		expect(nudge({ x: 5, y: 5 }, 'ArrowLeft', false)).toEqual({ x: 0, y: 5 });
		expect(nudge({ x: 5, y: 5 }, 'Enter', false)).toBeNull();
	});
	it('words the moves of a node', () => {
		const edges = [
			{ from: 'a', to: 'b', kind: 'move' as const, bend: 0 },
			{ from: 'a', to: 'c', kind: 'move' as const, bend: 0 },
			{ from: 'a', to: 'd', kind: 'move' as const, bend: 0 }
		];
		expect(movesText(edges, 'a', (id) => id.toUpperCase())).toBe('Moves to B, C and D');
		expect(movesText(edges, 'b', (id) => id)).toBe('No moves out');
	});
});
