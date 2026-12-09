import type { BatchOp, Item } from '@boardapp/shared';
import { api } from './api';

export interface BatchProgress {
	done: number;
	total: number;
	failed: number;
	waiting: number; // seconds we are pausing because the server said retryAfter
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Run ops through POST /batch in chunks of 10. When the server answers with `retryAfter`, wait that long
 * before the next chunk (doubling while it keeps asking), and send ops that failed with `rate_limited`
 * again (up to 3 tries each). `items` holds the changed items the server sent back; `complete` is true when
 * every successful op came with its item (then callers can merge them instead of refetching the list).
 */
export async function runBatch(
	sid: string,
	ops: BatchOp[],
	onProgress: (p: BatchProgress) => void,
	opts: { sleep?: (ms: number) => Promise<unknown>; chunk?: number; maxTries?: number } = {}
): Promise<{ failed: number; errors: string[]; items: Item[]; complete: boolean }> {
	const wait = opts.sleep ?? sleep;
	const size = opts.chunk ?? 10;
	const maxTries = opts.maxTries ?? 3;
	const queue = ops.map((op) => ({ op, tries: 0 }));
	const errors: string[] = [];
	let failed = 0;
	let done = 0;
	let pause = 0;
	const items = new Map<string, Item>();
	let complete = true;
	onProgress({ done, total: ops.length, failed, waiting: 0 });
	while (queue.length) {
		if (pause > 0) {
			onProgress({ done, total: ops.length, failed, waiting: pause });
			await wait(pause * 1000);
		}
		const chunk = queue.splice(0, size);
		const res = await api('POST /batch', { body: { sid, ops: chunk.map((c) => c.op) } });
		res.results.forEach((r, i) => {
			const c = chunk[i]!;
			if (r.ok) {
				done++;
				if (r.item) items.set(r.item.id, r.item);
				else complete = false;
			}
			else if (r.error === 'rate_limited' && ++c.tries < maxTries) queue.push(c);
			else {
				done++;
				failed++;
				if (r.error) errors.push(r.error);
			}
		});
		pause = res.retryAfter ? Math.min(60, Math.max(res.retryAfter, pause * 2)) : 0;
		onProgress({ done, total: ops.length, failed, waiting: 0 });
	}
	return { failed, errors, items: [...items.values()], complete };
}
