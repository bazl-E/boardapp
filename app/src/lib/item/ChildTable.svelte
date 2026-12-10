<!-- Child work items as a table: chosen columns (remembered per user), sortable headers, inline status change,
     and the N of M done progress bar. Rows come from the space's item list when loaded (childTable.ts). -->
<script lang="ts">
	import type { Item, ItemRef, SpaceDetail } from '@boardapp/shared';
	import { allowedTargets } from '@boardapp/shared/workflow';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { Columns3 } from '@lucide/svelte';
	import { qk } from '#lib/queries.js';
	import Menu from '#lib/ui/Menu.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import PriorityIcon from '#lib/ui/PriorityIcon.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import Avatar from '#lib/ui/Avatar.svelte';
	import { changeStatus } from './transition';
	import { CHILD_COLUMNS, childColumnsKey, childRows, doneCount, loadChildColumns, nextSort, sortChildren, toggleChildColumn, type ChildColumn, type Sort } from './childTable';

	let {
		sid,
		parentId,
		kids,
		all,
		space,
		spaceKey,
		canEdit,
		me
	}: { sid: string; parentId: string; kids: ItemRef[]; all: Item[]; space: SpaceDetail; spaceKey: string; canEdit: boolean; me: string } = $props();

	const qc = useQueryClient();

	function readCols(login: string): ChildColumn[] {
		try {
			return loadChildColumns(localStorage.getItem(childColumnsKey(login)));
		} catch {
			return loadChildColumns(null);
		}
	}
	let cols = $state<ChildColumn[]>(readCols(''));
	$effect(() => {
		cols = readCols(me);
	});
	function toggle(id: ChildColumn) {
		cols = toggleChildColumn(cols, id);
		try {
			localStorage.setItem(childColumnsKey(me), JSON.stringify(cols));
		} catch {
			/* private window: the choice lasts until reload */
		}
	}

	let sort = $state<Sort | null>(null);
	const doneIds = $derived(new Set(space.statuses.filter((s) => s.category === 'done').map((s) => s.id)));
	const done = $derived(doneCount(kids, doneIds));
	const rows = $derived(sortChildren(childRows(kids, all), sort, space));
	const label = (id: ChildColumn) => CHILD_COLUMNS.find((c) => c.id === id)!.label;
	const sprintName = (id: string | null) => space.sprints.find((s) => s.id === id)?.title ?? '';

	async function setStatus(row: Item, to: string) {
		if (!to || to === row.statusId) return;
		const ok = await changeStatus(qc, sid, space, row, to, me);
		if (ok) qc.invalidateQueries({ queryKey: qk.item(parentId) });
	}
	function targets(row: Item) {
		const allowed = allowedTargets(space.config, row.type, row.statusId);
		return space.statuses.filter((s) => s.id === row.statusId || allowed === 'all' || allowed.has(s.id));
	}
</script>

<div class="mb-1 flex items-center gap-2">
	<h2 class="text-sm font-semibold">Child work items</h2>
	{#if kids.length}<span class="ml-auto text-xs text-muted">{done} of {kids.length} done</span>{/if}
	<Menu label="Choose child table columns" triggerClass="icon-btn size-7 {kids.length ? '' : 'ml-auto'}" align="right">
		{#snippet trigger()}<Columns3 size={14} />{/snippet}
		{#snippet children(_close)}
			<p class="px-3 pt-1 pb-1 text-xs font-semibold text-muted">Columns</p>
			{#each CHILD_COLUMNS as c (c.id)}
				<button role="menuitemcheckbox" aria-checked={cols.includes(c.id)} class="menu-item" disabled={c.required} onclick={() => toggle(c.id)}>
					<input type="checkbox" tabindex="-1" aria-hidden="true" checked={cols.includes(c.id)} disabled={c.required} class="pointer-events-none" />
					{c.label}
				</button>
			{/each}
		{/snippet}
	</Menu>
</div>
{#if kids.length}
	<div class="mb-1 h-1.5 overflow-hidden rounded-pill bg-sunken" role="progressbar" aria-valuemin="0" aria-valuemax={kids.length} aria-valuenow={done} aria-label="Child items done">
		<div class="h-full bg-success" style="width:{(done / kids.length) * 100}%"></div>
	</div>
	<div class="overflow-x-auto">
		<table class="w-full text-sm" aria-label="Child work items">
			<thead>
				<tr class="border-b border-line text-left text-xs text-muted">
					{#each cols as c (c)}
						<th scope="col" class="px-2 py-1 font-semibold" aria-sort={sort?.col === c ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
							<button class="hover:underline" onclick={() => (sort = nextSort(sort, c))}>
								{label(c)}{sort?.col === c ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
							</button>
						</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each rows as r (r.id)}
					{@const isDone = r.state === 'CLOSED' || (!!r.statusId && doneIds.has(r.statusId))}
					{@const pr = space.priorities.find((p) => p.id === r.priorityId)}
					<tr class="border-b border-line last:border-0 hover:bg-hover" data-done={isDone ? 'true' : undefined} data-key={r.key}>
						{#each cols as c (c)}
							<td class="px-2 py-1 align-middle">
								{#if c === 'key'}
									<span class="flex items-center gap-1.5 whitespace-nowrap">
										<TypeIcon type={r.type} label={false} />
										<a href={`/s/${spaceKey}/item/${r.number}`} class="font-mono text-xs whitespace-nowrap text-muted hover:underline {isDone ? 'line-through' : ''}">{r.key}</a>
									</span>
								{:else if c === 'title'}
									<span class="line-clamp-2 min-w-32 {isDone ? 'text-muted line-through' : ''}">{r.title}</span>
								{:else if c === 'status'}
									{#if canEdit}
										<select class="input h-7 min-w-28 text-xs" aria-label={`Status of ${r.key}`} value={r.statusId ?? ''} onchange={(e) => { const v = e.currentTarget.value; e.currentTarget.value = r.statusId ?? ''; setStatus(r, v); }}>
											{#if !r.statusId}<option value="">No status</option>{/if}
											{#each targets(r) as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
										</select>
									{:else}
										<StatusLozenge status={space.statuses.find((s) => s.id === r.statusId)} />
									{/if}
								{:else if c === 'assignee'}
									{#if r.assignees.length}
										<span class="flex items-center gap-1 whitespace-nowrap"><Avatar user={r.assignees[0]!} size={20} />{r.assignees[0]!.name ?? r.assignees[0]!.login}{r.assignees.length > 1 ? ` +${r.assignees.length - 1}` : ''}</span>
									{:else}<span class="text-muted">{r.loaded ? 'Unassigned' : ''}</span>{/if}
								{:else if c === 'priority'}
									{#if pr}<span class="flex items-center gap-1 whitespace-nowrap"><PriorityIcon priority={pr} all={space.priorities} />{pr.name}</span>{/if}
								{:else if c === 'points'}
									<span class="tabular-nums">{r.points ?? ''}</span>
								{:else if c === 'sprint'}
									<span class="whitespace-nowrap">{sprintName(r.sprintId)}</span>
								{/if}
							</td>
						{/each}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}
