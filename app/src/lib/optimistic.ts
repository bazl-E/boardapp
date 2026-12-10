import { finishWrite, startWrite } from './pendingWrites';

/** The part of TanStack's QueryClient that optimistic updates need (so tests can use a plain fake). */
export interface CacheLike {
	getQueryData<T>(key: readonly unknown[]): T | undefined;
	setQueryData<T>(key: readonly unknown[], updater: T | ((old: T | undefined) => T | undefined)): unknown;
	cancelQueries?(filters: { queryKey: readonly unknown[] }): Promise<void>;
}

/**
 * Apply `update` to the cached value under `key` at once, run `run`, and put the old value back if it fails.
 * `onError` gets the error after the rollback (show a toast there). Returns the result, or undefined on failure.
 */
export async function optimistic<T, R>(
	cache: CacheLike,
	key: readonly unknown[],
	update: (old: T) => T,
	run: () => Promise<R>,
	opts: { onError?: (e: unknown) => void; onSuccess?: (r: R) => void } = {}
): Promise<R | undefined> {
	await cache.cancelQueries?.({ queryKey: key });
	const before = cache.getQueryData<T>(key);
	if (before !== undefined) cache.setQueryData<T>(key, update(before));
	try {
		const r = await run();
		opts.onSuccess?.(r);
		return r;
	} catch (e) {
		cache.setQueryData<T>(key, () => before);
		opts.onError?.(e);
		return undefined;
	}
}

type Keyed = { id: string };

/**
 * Optimistic change to one item of a cached list (REV-15). On failure only the fields this change touched
 * are put back, and only where the cache still holds the optimistic value: other items, later changes to
 * the same item and refetches that landed in between are kept. When a later change to the same item was sent
 * before this one's reply arrived, the reply is older than what the person sees: `onSuccess` is skipped and the
 * newest change's reply settles the item (pendingWrites.ts).
 */
export async function optimisticItem<I extends Keyed, R>(
	cache: CacheLike,
	key: readonly unknown[],
	id: string,
	update: (item: I) => I,
	run: () => Promise<R>,
	opts: { onError?: (e: unknown) => void; onSuccess?: (r: R) => void } = {}
): Promise<R | undefined> {
	await cache.cancelQueries?.({ queryKey: key });
	const list = cache.getQueryData<I[]>(key);
	const before = list?.find((x) => x.id === id);
	const changed: Partial<I> = {};
	const applied: Partial<I> = {};
	if (list && before) {
		const after = update(before);
		for (const k of Object.keys(after) as (keyof I)[]) {
			if (!Object.is(after[k], before[k])) {
				changed[k] = before[k];
				applied[k] = after[k];
			}
		}
		cache.setQueryData<I[]>(key, (old) => old?.map((x) => (x.id === id ? update(x) : x)));
	}
	const token = startWrite(id);
	try {
		const r = await run();
		if (finishWrite(id, token).newest) opts.onSuccess?.(r);
		return r;
	} catch (e) {
		finishWrite(id, token);
		cache.setQueryData<I[]>(key, (old) =>
			old?.map((x) => {
				if (x.id !== id) return x;
				const back = { ...x };
				for (const k of Object.keys(changed) as (keyof I)[]) if (Object.is(x[k], applied[k])) back[k] = changed[k] as I[keyof I];
				return back;
			})
		);
		opts.onError?.(e);
		return undefined;
	}
}
