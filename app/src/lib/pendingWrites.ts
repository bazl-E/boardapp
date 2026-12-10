/**
 * Changes to an item that the server has not confirmed yet.
 *
 * On real GitHub a move or field change takes seconds to confirm. A person can change the same item again before the
 * first reply arrives (drag a card to In Progress and straight back). While a newer change is in flight, anything the
 * server says about that item (the reply to an older change, a live refresh, a refetch of the list) is older than what
 * the person sees and must not replace it; otherwise the card jumps back and forth (found in use, 2026-12-10).
 * The reply to the newest change is applied as usual and settles the item.
 */

let counter = 0;
/** Item id to the number of its changes in flight. */
const inFlight = new Map<string, number>();
/** Item id to the token of its newest change. */
const newest = new Map<string, number>();

/** Call when a change to `id` is sent; pass the returned token to `finishWrite`. */
export function startWrite(id: string): number {
	const token = ++counter;
	newest.set(id, token);
	inFlight.set(id, (inFlight.get(id) ?? 0) + 1);
	return token;
}

/** Call when the server answered (or failed). `newest` is false when a later change to the same item was sent since. */
export function finishWrite(id: string, token: number): { newest: boolean } {
	const n = (inFlight.get(id) ?? 1) - 1;
	if (n <= 0) inFlight.delete(id);
	else inFlight.set(id, n);
	const isNewest = newest.get(id) === token;
	if (isNewest && n <= 0) newest.delete(id);
	return { newest: isNewest };
}

/** True while a change to `id` waits for the server. */
export function writing(id: string): boolean {
	return (inFlight.get(id) ?? 0) > 0;
}

/**
 * A server snapshot of a list, with the local copy kept for every item that still has a change in flight
 * (refetches and live refreshes must not undo a change the server has not confirmed yet).
 */
export function keepPending<T extends { id: string }>(server: T[], local: readonly T[] | undefined): T[] {
	if (!inFlight.size || !local) return server;
	const mine = new Map(local.filter((x) => writing(x.id)).map((x) => [x.id, x]));
	if (!mine.size) return server;
	return server.map((x) => mine.get(x.id) ?? x);
}

/** Tests only: forget every pending change. */
export function resetPendingWrites(): void {
	inFlight.clear();
	newest.clear();
}
