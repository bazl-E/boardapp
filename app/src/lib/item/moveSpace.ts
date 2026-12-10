// Move one work item to another space (row 191): which status and work type it gets there.
// The move itself is the bulk move's `transfer` batch op (transfer when the repo differs, add to the target
// Project, remove from this one), with the chosen status and type sent along.
import type { StatusOption } from '@boardapp/shared';

/**
 * The status to start in: the target status with the same name, else the first one of the same category,
 * else the target's first column (`fallback`).
 */
export function mapStatus(from: Pick<StatusOption, 'name' | 'category'> | undefined, target: Pick<StatusOption, 'id' | 'name' | 'category'>[], fallback: string | null): string | null {
	if (from) {
		const same = target.find((s) => s.name.toLowerCase() === from.name.toLowerCase());
		if (same) return same.id;
		const cat = target.find((s) => s.category === from.category);
		if (cat) return cat.id;
	}
	return fallback ?? target[0]?.id ?? null;
}

/** The work type to keep: the same name when the target has it, else the first of the same level, else the first type. */
export function mapType(type: string | null, target: { name: string; level?: number }[], levelOf: (t: string) => number | undefined): string | null {
	if (!type) return null;
	const same = target.find((t) => t.name.toLowerCase() === type.toLowerCase());
	if (same) return same.name;
	const lvl = levelOf(type);
	return target.find((t) => t.level === lvl)?.name ?? target[0]?.name ?? null;
}

/** The transfer op for one item: status and type go along only when they differ from what the move would do anyway. */
export function moveOp(itemId: string, toSid: string, repoId: string, statusId: string | null, type: string | null, keepType: string | null) {
	return {
		op: 'transfer' as const,
		itemId,
		toSid,
		repoId,
		...(statusId ? { statusId } : {}),
		...(type && type !== keepType ? { type } : {})
	};
}
