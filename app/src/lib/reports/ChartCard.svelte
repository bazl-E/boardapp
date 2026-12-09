<!-- A report card: title, short description, the chart, a legend, and a "Show table" switch with the same numbers. -->
<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		id: string;
		title: string;
		description?: string;
		legend?: { name: string; color: string }[];
		columns: string[];
		rows: (string | number)[][];
		empty?: boolean;
		/** What to say when `empty`. */
		emptyText?: string;
		/** Extra controls next to "Show table" (a sprint picker, a remove button). */
		actions?: Snippet;
		children: Snippet;
	}
	let { id, title, description, legend = [], columns, rows, empty = false, emptyText = 'Nothing to show for these filters.', actions, children }: Props = $props();
	let table = $state(false);
</script>

<section class="report-card rounded-md border border-line bg-raised p-4" data-testid="report-{id}" aria-labelledby="rc-{id}">
	<div class="mb-2 flex items-start gap-2">
		<div class="min-w-0 flex-1">
			<h2 id="rc-{id}" class="text-md font-semibold">{title}</h2>
			{#if description}<p class="text-sm text-muted">{description}</p>{/if}
		</div>
		{#if actions}<div class="no-print flex flex-wrap items-center gap-1">{@render actions()}</div>{/if}
		<button type="button" class="btn btn-subtle btn-sm no-print" aria-pressed={table} onclick={() => (table = !table)}>{table ? 'Show chart' : 'Show table'}</button>
	</div>
	{#if empty}
		<p class="py-8 text-center text-sm text-muted">{emptyText}</p>
	{:else}
		{#if !table}
			<div class="chart-only">{@render children()}</div>
			{#if legend.length > 1}
				<ul class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Legend">
					{#each legend as l (l.name)}
						<li class="flex min-w-0 max-w-56 items-center gap-1.5" title={l.name.length > 28 ? l.name : undefined}>
							<span class="inline-block size-3 shrink-0 rounded-xs" style="background:{l.color}"></span><span class="truncate">{l.name}</span>
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
		<div class="mt-2 max-h-72 overflow-auto {table ? '' : 'sr-only print-table'}">
			<table class="w-full border-collapse text-sm" data-testid="report-{id}-table">
				<caption class="sr-only">{title}</caption>
				<thead>
					<tr>{#each columns as c (c)}<th scope="col" class="border-b border-line px-2 py-1 text-left text-xs font-semibold text-muted">{c}</th>{/each}</tr>
				</thead>
				<tbody>
					{#each rows as r, i (i)}
						<tr>{#each r as v, j (j)}<td class="border-b border-line px-2 py-1 {typeof v === 'number' ? 'text-right tabular-nums' : ''}">{v}</td>{/each}</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>
