import { describe, expect, it } from 'vitest';
import { saveQueue } from '../src/lib/notifications/saveQueue';

type S = { digest: boolean; hour: number; events: string[]; address: string | null };
const START: S = { digest: false, hour: 8, events: ['assigned', 'status'], address: 'a@example.com' };

/** A server that answers only when told to, and keeps what it was sent. */
function setup() {
	let shown: S = START;
	const sent: S[] = [];
	const answers: { ok: () => void; fail: () => void }[] = [];
	const save = saveQueue<S>({
		read: () => shown,
		show: (v) => (shown = v),
		quiet: (p) => 'address' in p,
		send: (v) => (sent.push(v), new Promise<S>((ok, no) => answers.push({ ok: () => ok(v), fail: () => no(new Error('offline')) })))
	});
	const tick = () => new Promise((r) => setTimeout(r));
	return { save: (p: Partial<S>) => save(START, p), sent, answers, tick, shown: () => shown };
}

describe('saveQueue', () => {
	it('keeps a change made while an earlier save is answered', async () => {
		const t = setup();
		t.save({ digest: true });
		t.save({ hour: 7 });
		await t.tick();
		t.answers[0]!.ok();
		await t.tick();
		// The answer to the first save does not know the new hour yet: the screen still shows it.
		expect(t.shown()).toMatchObject({ digest: true, hour: 7 });
		t.save({ events: ['assigned'] });
		t.answers[1]!.ok();
		await t.tick();
		t.answers[2]!.ok();
		await t.tick();
		expect(t.sent.at(-1)).toMatchObject({ digest: true, hour: 7, events: ['assigned'] });
		expect(t.shown()).toMatchObject({ digest: true, hour: 7, events: ['assigned'] });
	});

	it('takes back only the change that failed', async () => {
		const t = setup();
		const first = t.save({ digest: true });
		t.save({ hour: 7 });
		await t.tick();
		t.answers[0]!.fail();
		await expect(first).rejects.toThrow('offline');
		await t.tick();
		expect(t.shown()).toMatchObject({ digest: false, hour: 7 });
		t.answers[1]!.ok();
		await t.tick();
		expect(t.sent[1]).toMatchObject({ digest: false, hour: 7 });
		expect(t.shown()).toMatchObject({ digest: false, hour: 7 });
	});

	it('shows a new address only once the server has taken it', async () => {
		const t = setup();
		t.save({ address: 'b@example.com' });
		await t.tick();
		expect(t.shown().address).toBe('a@example.com');
		t.answers[0]!.ok();
		await t.tick();
		expect(t.shown().address).toBe('b@example.com');
	});
});
