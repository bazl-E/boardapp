<!-- A filter chip: shows the field and how many values are picked; opens a panel with "is" or "is not", a search box and checkboxes. -->
<script lang="ts">
	import type { FilterClause } from '@boardapp/shared/reports/aggregate';
	import { ChevronDown } from '@lucide/svelte';

	interface Props {
		id: string;
		label: string;
		options: { value: string; label: string }[];
		clause: FilterClause | undefined;
		onchange: (c: FilterClause | undefined) => void;
	}
	let { id, label, options, clause, onchange }: Props = $props();
	let open = $state(false);
	let q = $state('');
	let root: HTMLDivElement | undefined = $state();
	let search: HTMLInputElement | undefined = $state();

	const picked = $derived(new Set(clause?.values ?? []));
	const op = $derived(clause?.op ?? '=');
	const shown = $derived(options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase())));
	const summary = $derived.by(() => {
		if (!picked.size) return '';
		const first = options.find((o) => picked.has(o.value))?.label ?? [...picked][0];
		return picked.size === 1 ? first : `${first} +${picked.size - 1}`;
	});

	function toggle(v: string) {
		const next = new Set(picked);
		if (next.has(v)) next.delete(v);
		else next.add(v);
		onchange(next.size ? { op, values: options.map((o) => o.value).filter((x) => next.has(x)) } : undefined);
	}
	function setOp(o: '=' | '!=') {
		if (clause) onchange({ ...clause, op: o });
		else opPending = o;
	}
	let opPending = $state<'=' | '!='>('=');
	// Follow the clause; a cleared clause (Clear, Reset to default) goes back to "is".
	$effect(() => {
		opPending = clause?.op ?? '=';
	});
	function toggleOpen() {
		open = !open;
		if (open) {
			q = '';
			queueMicrotask(() => search?.focus());
		}
	}
	function outside(e: PointerEvent) {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && open) {
			open = false;
			(root?.querySelector('button') as HTMLButtonElement | null)?.focus();
		}
	}
	// A value picked while "is not" is chosen and nothing was picked yet keeps the pending operator.
	function pick(v: string) {
		if (!clause) onchange({ op: opPending, values: [v] });
		else toggle(v);
	}
</script>

<svelte:window onpointerdown={outside} />

<div class="relative" bind:this={root} onkeydown={onKey} role="presentation">
	<button
		type="button"
		class="chip {picked.size ? 'chip-on' : ''}"
		aria-expanded={open}
		aria-controls="fc-{id}"
		data-testid="filter-{id}"
		onclick={toggleOpen}
	>
		<span>{label}</span>
		{#if picked.size}<span class="font-normal">{op === '!=' ? 'is not' : ':'} {summary}</span>{/if}
		<ChevronDown size={14} aria-hidden="true" />
	</button>
	{#if open}
		<div id="fc-{id}" class="motion-pop absolute top-full left-0 z-[60] mt-1 w-64 rounded-md border border-line bg-raised p-2 shadow-overlay" role="group" aria-label="{label} filter">
			<div class="mb-2 flex gap-1" role="radiogroup" aria-label="Match">
				<button type="button" role="radio" aria-checked={(clause?.op ?? opPending) === '='} class="btn btn-sm flex-1 {(clause?.op ?? opPending) === '=' ? 'btn-primary' : 'btn-secondary'}" onclick={() => setOp('=')}>is</button>
				<button type="button" role="radio" aria-checked={(clause?.op ?? opPending) === '!='} class="btn btn-sm flex-1 {(clause?.op ?? opPending) === '!=' ? 'btn-primary' : 'btn-secondary'}" onclick={() => setOp('!=')} data-testid="filter-{id}-not">is not</button>
			</div>
			<input bind:this={search} bind:value={q} class="input mb-2 h-8 w-full" placeholder="Search {label.toLowerCase()}" aria-label="Search {label.toLowerCase()}" />
			<ul class="max-h-60 overflow-auto">
				{#each shown as o (o.value)}
					<li>
						<label class="flex cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1 text-sm hover:bg-hover">
							<input type="checkbox" checked={picked.has(o.value)} onchange={() => pick(o.value)} />
							<span class="truncate">{o.label}</span>
						</label>
					</li>
				{:else}
					<li class="px-1.5 py-1 text-sm text-muted">No matches</li>
				{/each}
			</ul>
			{#if picked.size}
				<button type="button" class="btn btn-subtle btn-sm mt-1 w-full" onclick={() => onchange(undefined)}>Clear</button>
			{/if}
		</div>
	{/if}
</div>
