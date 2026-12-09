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
 * Run ops through POST /batch in chunks of 10. When the server answers with `retryAfter`,
 * wait that long before the next chunk (and keep waiting longer if it keeps asking).
 */
export async function runBatch(
	sid: string,
	ops: BatchOp[],
	onProgress: (p: BatchProgress) => void,
	opts: { sleep?: (ms: number) => Promise<unknown>; chunk?: number } = {}
): Promise<{ items: Item[]; failed: number }> {
	const wait = opts.sleep ?? sleep;
	const size = opts.chunk ?? 10;
	const items: Item[] = [];
	let failed = 0;
	let done = 0;
	let pause = 0;
	onProgress({ done, total: ops.length, failed, waiting: 0 });
	for (let i = 0; i < ops.length; i += size) {
		if (pause > 0) {
			onProgress({ done, total: ops.length, failed, waiting: pause });
			await wait(pause * 1000);
		}
		const chunk = ops.slice(i, i + size);
		const res = await api('POST /batch', { body: { sid, ops: chunk } });
		for (const r of res.results) {
			if (r.ok && r.item) items.push(r.item);
			if (!r.ok) failed++;
		}
		done += chunk.length;
		pause = res.retryAfter ? Math.max(res.retryAfter, pause * 2 || res.retryAfter) : 0;
		onProgress({ done, total: ops.length, failed, waiting: 0 });
	}
	return { items, failed };
}
