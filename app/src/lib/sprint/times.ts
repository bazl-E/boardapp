/** Sprint start and end times (row 165): the dialog works in the person's local time, the config stores UTC. */

/** `YYYY-MM-DD` and `HH:MM` in local time as an ISO date-time (UTC). */
export function toIsoAt(date: string, time: string): string {
	const [y, m, d] = date.split('-').map(Number);
	const [hh, mm] = time.split(':').map(Number);
	return new Date(y!, m! - 1, d!, hh ?? 0, mm ?? 0).toISOString();
}

/** An ISO date-time as local `YYYY-MM-DD` and `HH:MM`. */
export function localParts(iso: string): { date: string; time: string } {
	const d = new Date(iso);
	const p = (n: number) => String(n).padStart(2, '0');
	return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}
