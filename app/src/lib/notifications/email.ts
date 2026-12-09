/** Small helpers for the email settings and filter subscription UI. */

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The browser's IANA time zone (UTC when it cannot tell). */
export function browserTimeZone(): string {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
	} catch {
		return 'UTC';
	}
}

/** 0 -> "00:00", 13 -> "13:00". */
export function hourLabel(h: number): string {
	return `${String(h).padStart(2, '0')}:00`;
}
