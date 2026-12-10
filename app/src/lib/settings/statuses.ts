// Writing the Status field's options (board settings and the board's "Add status column"), shared so both resend
// the request while the Worker still has items to move (REV-02).
import type { StatusOption } from '@boardapp/shared';
import type { QueryClient } from '@tanstack/svelte-query';
import { api } from '#lib/api.js';
import { qk } from '#lib/queries.js';
import { toast, toastError } from '#lib/toast.svelte.js';

export type StatusInput = Omit<StatusOption, 'id'> & { id?: string };

/** Writes the statuses; returns the new list, or null after a toast when it failed. */
export async function putStatuses(qc: QueryClient, sid: string, options: StatusInput[], moves: Record<string, string> = {}): Promise<StatusOption[] | null> {
	try {
		// While pendingMoves > 0 the same request must be sent again, with the previous answer's cursor so the scan
		// goes on past the items it already read.
		let cursor: string | undefined;
		let statuses: StatusOption[] = [];
		for (let i = 0; i < 200; i++) {
			const r = await api('PUT /spaces/:sid/statuses', { params: { sid }, body: { options, moves, cursor } });
			statuses = r.statuses;
			if (!r.pendingMoves) break;
			cursor = r.cursor ?? undefined;
			toast(`Moving items: ${r.pendingMoves} left…`);
		}
		await qc.invalidateQueries({ queryKey: qk.space(sid) });
		await qc.invalidateQueries({ queryKey: qk.items(sid) });
		return statuses;
	} catch (e) {
		toastError(e, 'Could not change statuses');
		return null;
	}
}
