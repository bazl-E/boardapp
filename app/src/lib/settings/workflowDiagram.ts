// Workflow diagram (Workflow settings): statuses as nodes, allowed moves as arrows. Automatic layout puts one
// column per status category (to do, in progress, done) with an "Any status" node on the left for global targets
// (and for every target in a free workflow). Saved positions (config `workflow.positions`) win over the automatic
// ones. Pure geometry, unit tested; WorkflowDiagram.svelte draws it.
import type { StatusCategory } from '@boardapp/shared';
import type { WorkflowRules } from '@boardapp/shared/workflow';

export const NODE_W = 160;
export const NODE_H = 44;
const COL_GAP = 120;
const ROW_GAP = 40;
const MARGIN = 40;
/** Id of the "Any status" node. */
export const ANY = '*';

export interface DiagramNode {
	id: string;
	name: string;
	category: StatusCategory | 'any';
	x: number;
	y: number;
}
export interface DiagramEdge {
	from: string;
	to: string;
	/** 'move': a ticked from-to move; 'any': from any status (a global target, or every move in a free workflow). */
	kind: 'move' | 'any';
	/** Sideways bend in px, so two arrows between the same nodes (one each way) do not overlap. */
	bend: number;
}
export type Positions = Record<string, { x: number; y: number }>;

const CATS: StatusCategory[] = ['todo', 'inprogress', 'done'];

/** Nodes and arrows for a workflow. */
export function buildDiagram(statuses: { id: string; name: string; category: StatusCategory }[], rules: WorkflowRules, saved: Positions = {}): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
	const ids = new Set(statuses.map((s) => s.id));
	const edges: DiagramEdge[] = [];
	const seen = new Set<string>();
	const add = (from: string, to: string, kind: DiagramEdge['kind']) => {
		const k = `${from}>${to}`;
		if (from === to || !ids.has(to) || (from !== ANY && !ids.has(from)) || seen.has(k)) return;
		seen.add(k);
		edges.push({ from, to, kind, bend: 0 });
	};
	if (rules.mode === 'free') for (const s of statuses) add(ANY, s.id, 'any');
	else {
		for (const g of rules.global) add(ANY, g, 'any');
		for (const t of rules.transitions) add(t.from, t.to, t.from === ANY ? 'any' : 'move');
	}
	for (const e of edges) if (seen.has(`${e.to}>${e.from}`)) e.bend = 22;

	const hasAny = edges.some((e) => e.from === ANY);
	const cols = CATS.map((c) => statuses.filter((s) => s.category === c));
	const used = cols.filter((c) => c.length);
	const x0 = MARGIN + (hasAny ? NODE_W + COL_GAP : 0);
	const nodes: DiagramNode[] = [];
	used.forEach((col, ci) =>
		col.forEach((s, ri) => {
			const auto = { x: x0 + ci * (NODE_W + COL_GAP), y: MARGIN + ri * (NODE_H + ROW_GAP) };
			nodes.push({ id: s.id, name: s.name, category: s.category, ...(saved[s.id] ?? auto) });
		})
	);
	if (hasAny) {
		const tallest = Math.max(1, ...used.map((c) => c.length));
		const auto = { x: MARGIN, y: MARGIN + ((tallest - 1) * (NODE_H + ROW_GAP)) / 2 };
		nodes.unshift({ id: ANY, name: 'Any status', category: 'any', ...(saved[ANY] ?? auto) });
	}
	// Arrows inside one column (same x) that skip a node would run through it: bend them out.
	for (const e of edges) {
		const a = nodes.find((n) => n.id === e.from);
		const b = nodes.find((n) => n.id === e.to);
		if (a && b && !e.bend && a.x === b.x && Math.abs(a.y - b.y) > NODE_H + ROW_GAP) e.bend = 60;
	}
	return { nodes, edges };
}

/** Where the line from the centre of a node towards (tx, ty) leaves the node's box. */
export function boxExit(n: { x: number; y: number }, tx: number, ty: number): { x: number; y: number } {
	const cx = n.x + NODE_W / 2;
	const cy = n.y + NODE_H / 2;
	const dx = tx - cx;
	const dy = ty - cy;
	if (!dx && !dy) return { x: cx, y: cy };
	const sx = dx ? NODE_W / 2 / Math.abs(dx) : Infinity;
	const sy = dy ? NODE_H / 2 / Math.abs(dy) : Infinity;
	const s = Math.min(sx, sy);
	return { x: cx + dx * s, y: cy + dy * s };
}

/** SVG path for an arrow between two nodes (a quadratic curve when bent), ending on the target's border. */
export function edgePath(a: { x: number; y: number }, b: { x: number; y: number }, bend: number): string {
	const ax = a.x + NODE_W / 2;
	const ay = a.y + NODE_H / 2;
	const bx = b.x + NODE_W / 2;
	const by = b.y + NODE_H / 2;
	const len = Math.hypot(bx - ax, by - ay) || 1;
	// Control point: the midpoint pushed sideways (to the right of the travel direction).
	const mx = (ax + bx) / 2 + (-(by - ay) / len) * bend;
	const my = (ay + by) / 2 + ((bx - ax) / len) * bend;
	const s = boxExit(a, bend ? mx : bx, bend ? my : by);
	const e = boxExit(b, bend ? mx : ax, bend ? my : ay);
	const r = (v: number) => Math.round(v * 10) / 10;
	return bend ? `M${r(s.x)},${r(s.y)} Q${r(mx)},${r(my)} ${r(e.x)},${r(e.y)}` : `M${r(s.x)},${r(s.y)} L${r(e.x)},${r(e.y)}`;
}

export interface View {
	scale: number;
	tx: number;
	ty: number;
}
export const MIN_SCALE = 0.3;
export const MAX_SCALE = 2.5;
export const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(s * 100) / 100));

/** The view that fits every node into a box of width x height with `pad` px around (never zooms in past 1). */
export function fitView(nodes: { x: number; y: number }[], width: number, height: number, pad = 24): View {
	if (!nodes.length || width <= 0 || height <= 0) return { scale: 1, tx: 0, ty: 0 };
	const minX = Math.min(...nodes.map((n) => n.x));
	const minY = Math.min(...nodes.map((n) => n.y));
	const maxX = Math.max(...nodes.map((n) => n.x + NODE_W));
	const maxY = Math.max(...nodes.map((n) => n.y + NODE_H));
	const scale = clampScale(Math.min(1, (width - pad * 2) / (maxX - minX), (height - pad * 2) / (maxY - minY)));
	return { scale, tx: Math.round((width - (maxX - minX) * scale) / 2 - minX * scale), ty: Math.round((height - (maxY - minY) * scale) / 2 - minY * scale) };
}

/** Zoom by `factor` around the point (px, py) of the viewport, so that point stays put. */
export function zoomAt(v: View, factor: number, px: number, py: number): View {
	const scale = clampScale(v.scale * factor);
	const k = scale / v.scale;
	return { scale, tx: Math.round(px - (px - v.tx) * k), ty: Math.round(py - (py - v.ty) * k) };
}

/** Arrow-key node move: 10 px a press, 50 with Shift. Null for other keys. */
export function nudge(p: { x: number; y: number }, key: string, shift: boolean): { x: number; y: number } | null {
	const step = shift ? 50 : 10;
	const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
	const m = d[key];
	return m ? { x: Math.max(0, p.x + m[0]), y: Math.max(0, p.y + m[1]) } : null;
}

/** "Moves to Done and In Review" for a node's accessible name. */
export function movesText(edges: DiagramEdge[], id: string, nameOf: (id: string) => string): string {
	const to = edges.filter((e) => e.from === id).map((e) => nameOf(e.to));
	if (!to.length) return 'No moves out';
	return `Moves to ${to.length < 2 ? to[0] : `${to.slice(0, -1).join(', ')} and ${to[to.length - 1]}`}`;
}
