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
