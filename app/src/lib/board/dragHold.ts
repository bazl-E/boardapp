/**
 * Holds data updates while a drag is in progress on the board or the backlog.
 *
 * Refetch results and live hints that land between a pointer press and the drop are queued here instead of
 * replacing the lists the drag library is working on; `end()` hands back the merged result to apply after the drop.
 * Updates are keyed by item id: a later snapshot replaces an earlier one, a single-item update (a live hint) replaces
 * that item in whatever snapshot is queued, and nothing offered during the hold is lost.
 */
export class DragHold<T extends { id: string }> {
	#active = false;
	#base: T[] | null = null;
	#patches = new Map<string, T>();
	#removed = new Set<string>();

	get active(): boolean {
		return this.#active;
	}

	/** Starts holding (a pointer went down on a draggable row). Calling it again while active is harmless. */
	begin(): void {
		if (this.#active) return;
		this.#active = true;
		this.#clear();
	}

	/** A whole new list (a refetch or a cache write). Supersedes earlier single-item updates. */
	offerAll(items: readonly T[]): void {
		this.#base = [...items];
		this.#patches.clear();
		this.#removed.clear();
	}

	/** One changed item (a live hint). */
	offerOne(item: T): void {
		this.#removed.delete(item.id);
		this.#patches.set(item.id, item);
	}

	/** One item that went away. */
	offerRemoved(id: string): void {
		this.#patches.delete(id);
		this.#removed.add(id);
	}

	/** True when something was queued since `begin()`. */
	get pending(): boolean {
		return this.#base !== null || this.#patches.size > 0 || this.#removed.size > 0;
	}

	/**
	 * Stops holding and returns what to apply: the queued updates merged onto `current` (or onto the queued snapshot
	 * when there is one), in order, keyed by id. null when nothing was queued.
	 */
	end(current: readonly T[] = []): T[] | null {
		if (!this.#active) return null;
		this.#active = false;
		if (!this.pending) return null;
		const out = mergeById(this.#base ?? current, this.#patches, this.#removed);
		this.#clear();
		return out;
	}

	#clear() {
		this.#base = null;
		this.#patches.clear();
		this.#removed.clear();
	}
}

/** `base` with `patches` replacing items of the same id (new ids appended, in insertion order) and `removed` left out. */
export function mergeById<T extends { id: string }>(base: readonly T[], patches: ReadonlyMap<string, T>, removed: ReadonlySet<string> = new Set()): T[] {
	const seen = new Set<string>();
	const out: T[] = [];
	for (const x of base) {
		if (removed.has(x.id)) continue;
		seen.add(x.id);
		out.push(patches.get(x.id) ?? x);
	}
	for (const [id, x] of patches) if (!seen.has(id) && !removed.has(id)) out.push(x);
	return out;
}

/** Where a row dropped at `y` goes among rows whose vertical centres are `centers` (top to bottom). */
export function indexAtY(centers: readonly number[], y: number): number {
	let i = 0;
	while (i < centers.length && centers[i]! < y) i++;
	return i;
}
