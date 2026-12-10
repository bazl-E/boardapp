// Item view helpers for custom field kinds: the time stamp editor works in local time (datetime-local inputs),
// the stored value is an ISO time in UTC.

const pad = (n: number) => String(n).padStart(2, '0');

/** A stored ISO time as a datetime-local input value (local time, minutes), or '' when empty or unreadable. */
export function toLocalInput(v: string | number | null | undefined): string {
	if (v === null || v === undefined || v === '') return '';
	const d = new Date(String(v));
	if (Number.isNaN(d.getTime())) return '';
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A datetime-local input value (local time) as an ISO time, or '' to clear. */
export function fromLocalInput(v: string): string {
	if (!v) return '';
	const d = new Date(v);
	return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}
