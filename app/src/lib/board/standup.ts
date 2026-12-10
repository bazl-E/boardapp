// Row 33: stand-up mode steps through the people on the board one at a time and filters the board to each.
import type { Item, SpaceConfig, User } from '@boardapp/shared';

export const UNASSIGNED = '__unassigned';

/** Stand-up mode on the board: off unless the space turns it on (Details settings, Features, row 141). */
export const standupsOn = (cfg: Pick<SpaceConfig, 'features'> | undefined) => cfg?.features?.standups === true;

export interface Speaker {
	/** Login, or UNASSIGNED. */
	id: string;
	user: User | null;
	name: string;
	count: number;
}

/** Everyone with a card on the board (any assignee of a card), by name, then "Unassigned" when some cards have nobody. */
export function speakersOf(items: Item[]): Speaker[] {
	const by = new Map<string, Speaker>();
	let none = 0;
	for (const it of items) {
		if (!it.assignees.length) none++;
		for (const u of it.assignees) {
			const s = by.get(u.login) ?? { id: u.login, user: u, name: u.name || u.login, count: 0 };
			s.count++;
			by.set(u.login, s);
		}
	}
	const out = [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
	if (none) out.push({ id: UNASSIGNED, user: null, name: 'Unassigned', count: none });
	return out;
}

/** Whether a card belongs to the speaker. */
export function isSpeakers(it: Item, speakerId: string): boolean {
	return speakerId === UNASSIGNED ? it.assignees.length === 0 : it.assignees.some((a) => a.login === speakerId);
}

/** The next (dir 1) or previous (-1) speaker index, clamped; -1 when there is nobody. */
export function stepSpeaker(count: number, at: number, dir: 1 | -1): number {
	if (count <= 0) return -1;
	return Math.max(0, Math.min(count - 1, at + dir));
}

/** "m:ss" for a countdown in seconds (never negative). */
export function clock(seconds: number): string {
	const s = Math.max(0, Math.round(seconds));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
