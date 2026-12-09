/**
 * Calm drag and drop for the board and the backlog (like Jira's board):
 * - nothing is inserted into a column's flow when a drag starts; status zones are an overlay on the hovered column;
 * - only the container under the pointer is highlighted (svelte-dnd-action would outline every zone);
 * - a dropped card is pinned where it was dropped until the server's order agrees, so refetches and live hints
 *   do not move it again.
 */
import { allowedTargets, type BoardColumn, type SpaceConfig } from '@boardapp/shared';

export const DRAG_MS = 150;

export function prefersReducedMotion(): boolean {
	try {
		return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	} catch {
		return false;
	}
}

/**
 * Statuses a dragged item may land in (inventory 10): the space workflow, or its work type's own workflow, through
 * `allowedTargets` from shared. null when any status is fine.
 */
export function dragTargets(config: Pick<SpaceConfig, 'workflow'>, item: { type?: string | null; statusId: string | null } | undefined): Set<string> | null {
	const t = allowedTargets(config, item?.type ?? null, item?.statusId ?? null);
	return t === 'all' ? null : t;
}

/** Statuses an item in `from` may move to; null when the workflow is free (any status). */
export function allowedStatuses(workflow: SpaceConfig['workflow'], from: string | null): Set<string> | null {
	if (workflow.mode !== 'restricted' || !from) return null;
	const out = new Set<string>([from, ...workflow.global]);
	for (const t of workflow.transitions) if (t.from === from || t.from === '*') out.add(t.to);
	return out;
}

export function columnAllowed(col: Pick<BoardColumn, 'statuses'>, allowed: Set<string> | null): boolean {
	return !allowed || col.statuses.some((s) => allowed.has(s));
}

/**
 * The status drop zones over a column while a card hovers it, top to bottom. Only columns with two or more
 * statuses get zones. In the card's own column the slot of its current status is `null`: no zone there, the
 * pointer reorders the card instead. Statuses the workflow does not allow are left out.
 */
export function zonesFor(col: Pick<BoardColumn, 'statuses'>, current: string | null, isSource: boolean, allowed: Set<string> | null): (string | null)[] {
	if (col.statuses.length < 2) return [];
	const out: (string | null)[] = [];
	for (const s of col.statuses) {
		if (isSource && s === current) out.push(null);
		else if (!allowed || allowed.has(s)) out.push(s);
	}
	return out.some((s) => s !== null) ? out : [];
}

/** Which zone (index) a pointer at `y` is over, for zones splitting [top, top + height) evenly. -1 when outside. */
export function zoneIndexAt(count: number, top: number, height: number, y: number): number {
	if (count <= 0 || height <= 0 || y < top || y >= top + height) return -1;
	return Math.min(count - 1, Math.floor(((y - top) / height) * count));
}

/** The key (data-drop-key) of the drop container under the pointer, with its box. */
export function hitContainer(x: number, y: number, root: ParentNode = document): { key: string; rect: DOMRect } | null {
	for (const el of root.querySelectorAll<HTMLElement>('[data-drop-key]')) {
		const r = el.getBoundingClientRect();
		if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return { key: el.dataset.dropKey!, rect: r };
	}
	return null;
}

/** Follows the pointer (mouse or touch) until the returned stop function runs. */
export function trackPointer(on: (x: number, y: number) => void): () => void {
	const mm = (e: MouseEvent) => on(e.clientX, e.clientY);
	const tm = (e: TouchEvent) => {
		const t = e.touches[0];
		if (t) on(t.clientX, t.clientY);
	};
	window.addEventListener('mousemove', mm, { capture: true, passive: true });
	window.addEventListener('touchmove', tm, { capture: true, passive: true });
	return () => {
		window.removeEventListener('mousemove', mm, { capture: true });
		window.removeEventListener('touchmove', tm, { capture: true });
	};
}

/** Where a card was dropped: in container `box`, right after `afterId` (null = first). */
export interface Pin {
	id: string;
	box: string;
	afterId: string | null;
	until: number;
}

/**
 * Puts pinned items back where they were dropped. A pin applies only while the item is still in the same
 * container (the server agreeing on its status or sprint) and its `afterId` neighbour is there too; otherwise the
 * data wins. Lists are not changed in place.
 */
export function applyPins<T extends { id: string }>(lists: Record<string, T[]>, pins: Pin[], now = Date.now()): Record<string, T[]> {
	let out = lists;
	for (const p of pins) {
		if (p.until < now) continue;
		const list = out[p.box];
		const i = list?.findIndex((x) => x.id === p.id) ?? -1;
		if (!list || i < 0) continue;
		const rest = list.filter((x) => x.id !== p.id);
		const at = p.afterId === null ? 0 : rest.findIndex((x) => x.id === p.afterId) + 1;
		if (p.afterId !== null && at === 0) continue;
		if (at === i) continue;
		const next = [...rest.slice(0, at), list[i]!, ...rest.slice(at)];
		out = { ...out, [p.box]: next };
	}
	return out;
}

/** How long a drop is pinned: long enough for the write, its live hint and the refetch to land. */
export const PIN_MS = 8000;

/** Adds a pin for `id` (replacing an older one for the same item) and drops expired ones. */
export function addPin(pins: Pin[], pin: Omit<Pin, 'until'>, now = Date.now()): Pin[] {
	return [...pins.filter((p) => p.id !== pin.id && p.until >= now), { ...pin, until: now + PIN_MS }];
}
