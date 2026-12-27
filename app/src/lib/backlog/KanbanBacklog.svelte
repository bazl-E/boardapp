<!-- Kanban backlog (inventory 15): the first board column's items, plus "Selected for development" (the next
     column). Dragging a row into "Selected for development" moves it onto the board. -->
<script lang="ts">
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import type { BoardColumn, Item, SpaceDetail } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { tick } from 'svelte';
	import { dndzone, type DndEvent } from 'svelte-dnd-action';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { liveSearch } from '#lib/liveUrl.js';
	import { afterItemIdFor, byPosition } from '#lib/board.js';
	import { moveItem, positionBetween } from '#lib/item/actions.js';
	import { dragTargets } from '#lib/board/drag.js';
	import { toast } from '#lib/toast.svelte.js';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';

	let { sid, space, items, backlog, selected, canWrite, spaceKey }: { sid: string; space: SpaceDetail; items: Item[]; backlog: BoardColumn; selected: BoardColumn; canWrite: boolean; spaceKey: string } = $props();
	const qc = useQueryClient();

	type DItem = Item & { isDndShadowItem?: boolean };
	const boxes = $derived([
		{ id: 'selected', name: 'Selected for development', col: selected, hint: 'Ready to start. These items show in the first column of the board.' },
		{ id: 'backlog', name: 'Backlog', col: backlog, hint: 'Work waiting to be picked. Drag items up to put them on the board.' }
	]);
	let lists = $state.raw<Record<string, DItem[]>>({});
	let dragging = $state(false);
	$effect(() => {
		const next: Record<string, DItem[]> = {};
		for (const b of boxes) next[b.id] = items.filter((i) => !!i.statusId && b.col.statuses.includes(i.statusId)).sort(byPosition);
		if (!dragging) lists = next;
	});
	let rendered = $state(0);
	$effect(() => {
		void lists;
		tick().then(() => rendered++);
	});

	function consider(id: string, e: CustomEvent<DndEvent<DItem>>) {
		dragging = true;
		lists = { ...lists, [id]: e.detail.items };
	}
	function finalize(id: string, e: CustomEvent<DndEvent<DItem>>) {
		const list = e.detail.items;
		lists = { ...lists, [id]: list };
		setTimeout(() => (dragging = false), 0);
		const iid = e.detail.info.id;
		if (!list.some((x) => x.id === iid)) return;
		const item = items.find((x) => x.id === iid);
		if (!item) return;
		const col = boxes.find((b) => b.id === id)!.col;
		const allowed = dragTargets(space.config, item);
		const statusId = item.statusId && col.statuses.includes(item.statusId) ? item.statusId : (col.statuses.find((s) => !allowed || allowed.has(s)) ?? null);
		if (!statusId) {
			toast(`The workflow does not allow moving ${item.key} to ${col.name}`, 'error');
			lists = { ...lists, [id]: list.filter((x) => x.id !== iid) };
			dragging = true;
			setTimeout(() => (dragging = false), 0);
			return;
		}
		const idx = list.findIndex((x) => x.id === iid);
		moveItem(qc, sid, item, { statusId, afterItemId: afterItemIdFor(list, iid), position: positionBetween(list[idx - 1], list[idx + 1]) });
	}
	function open(it: Item, e: MouseEvent) {
		if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
		e.preventDefault();
		const sp = new URLSearchParams(liveSearch(page.url));
		sp.set('item', String(it.number));
		goto(`?${sp}`, { reset: false });
	}
</script>

<div class="mt-3 flex flex-col gap-6">
	{#each boxes as b (b.id)}
		<section aria-labelledby={`kb-${b.id}`}>
			<div class="mb-1 flex items-baseline gap-2 px-1">
				<h2 id={`kb-${b.id}`} class="text-md font-semibold">{b.name}</h2>
				<span class="text-sm text-muted">{(lists[b.id] ?? []).filter((x) => !x.isDndShadowItem).length} items</span>
			</div>
			<p class="mb-2 px-1 text-sm text-muted">{b.hint}</p>
			<div
				class="flex min-h-10 flex-col overflow-hidden rounded-sm border border-line"
				role="list"
				aria-label={b.name}
				use:dndzone={{ items: lists[b.id] ?? [], type: 'kanban-row', flipDurationMs: rendered >= 0 ? 0 : 0, dragDisabled: !canWrite, dropTargetStyle: {}, morphDisabled: true }}
				onconsider={(e) => consider(b.id, e)}
				onfinalize={(e) => finalize(b.id, e)}
			>
				{#each lists[b.id] ?? [] as it (it.id)}
					<div role="listitem" data-row-id={it.id}>
						{#if it.isDndShadowItem}
							<div class="h-row border border-dashed border-[var(--ba-drop-border)] bg-[var(--ba-drop-bg)]"></div>
						{:else}
							<a href={`/s/${spaceKey}/item/${it.number}`} class="flex h-row items-center gap-2 border-b border-line bg-surface px-3 text-sm hover:bg-hover" onclick={(e) => open(it, e)}>
								<TypeIcon type={it.type} />
								<ItemKey itemKey={it.key} compact />
								<span class="min-w-0 flex-1 truncate">{it.title}</span>
								<StatusLozenge status={space.statuses.find((s) => s.id === it.statusId)} />
							</a>
						{/if}
					</div>
				{/each}
			</div>
			{#if (lists[b.id] ?? []).length === 0}
				<p class="mt-1 rounded-sm border-2 border-dashed border-line px-3 py-4 text-center text-sm text-muted">Nothing here. Drag items in.</p>
			{/if}
		</section>
	{/each}
</div>
