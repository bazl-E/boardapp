<!-- Summary tab: what happened in the space lately. Tiles for the last 7 days, the status overview donut, recent
     activity (from the report history), items per priority, per work type and per assignee, and epic progress. All
     from the items the space already loaded, except the activity feed. -->
<script lang="ts">
	import type { ItemHistory } from '@boardapp/shared/reports/history';
	import { workload } from '@boardapp/shared/reports/aggregate';
	import { CircleCheck, CalendarClock, FilePlus2, Pencil } from '@lucide/svelte';
	import { getSpaceCtx, ui } from '#lib/ui.svelte.js';
	import { cachedHistory, loadHistory } from '#lib/reports/history.js';
	import { activityText, categorySlices, DAY, epicProgress, percent, prioritySlices, recentActivity, summaryTiles, typeSlices } from '#lib/reports/summary.js';
	import ChartCard from '#lib/reports/ChartCard.svelte';
	import BarChart from '#lib/reports/BarChart.svelte';
	import Donut from '#lib/reports/Donut.svelte';
	import TypeIcon from '#lib/ui/TypeIcon.svelte';
	import ItemKey from '#lib/ui/ItemKey.svelte';

	const ctx = getSpaceCtx();
	const space = $derived(ctx.space);
	const items = $derived(ctx.items ?? []);
	const me = $derived(ui.me?.user.login ?? null);
	const now = Date.now();

	const tiles = $derived(space ? summaryTiles(items, space.statuses, now) : null);
	const cats = $derived(space ? categorySlices(items, space.statuses) : []);
	const CAT_COLORS = { todo: 'var(--ba-priority-lowest)', inprogress: 'var(--ba-priority-low)', done: 'var(--ba-success)', none: 'var(--ba-border-input)' };
	const prios = $derived(space ? prioritySlices(items, space.priorities) : []);
	const types = $derived(typeSlices(items));
	const load = $derived(workload(items));
	const levels = $derived(Object.entries(space?.config.workTypes.levels ?? {}).map(([n, l]) => [n.toLowerCase(), l] as const));
	const isEpic = (t: string | null) => !!t && (levels.find(([n]) => n === t.toLowerCase())?.[1] === 1 || t.toLowerCase() === 'epic');
	const epics = $derived(space ? epicProgress(items, space.statuses, isEpic) : []);
	const nameOfUser = (login: string | null) => (login == null ? 'Unassigned' : login === me ? `${login} (you)` : login);

	/* recent activity: the report history, loaded once per session (shared with the Reports tab) */
	let history = $state<ItemHistory[] | null>(null);
	let loading = $state(0);
	let failed = $state(false);
	let loadingFor = '';
	$effect(() => {
		const sid = ctx.sid;
		if (!sid || loadingFor === sid) return;
		loadingFor = sid;
		history = cachedHistory(sid);
		if (history) return;
		loadHistory(sid, (n) => (loading = n))
			.then((h) => (history = h))
			.catch(() => (failed = true));
	});
	const byId = $derived(new Map(items.map((it) => [it.id, it])));
	const feed = $derived(history ? recentActivity(history, 30, now - 14 * DAY).filter((a) => byId.has(a.itemId)).slice(0, 15) : []);
	const when = (at: string) => {
		const mins = Math.round((now - Date.parse(at)) / 60_000);
		if (mins < 60) return mins <= 1 ? 'just now' : `${mins} minutes ago`;
		const hours = Math.round(mins / 60);
		if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
		const days = Math.round(hours / 24);
		return `${days} day${days === 1 ? '' : 's'} ago`;
	};
	const TILES = [
		{ k: 'completed', I: CircleCheck, text: 'done in the last 7 days' },
		{ k: 'updated', I: Pencil, text: 'updated in the last 7 days' },
		{ k: 'created', I: FilePlus2, text: 'created in the last 7 days' },
		{ k: 'dueSoon', I: CalendarClock, text: 'due in the next 7 days or overdue' }
	] as const;
</script>

<svelte:head><title>Summary · {space?.name ?? ctx.key} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pt-4 pb-16 max-sm:px-4">
	<h1 class="sr-only">Summary</h1>
	{#if !space || ctx.itemsLoading}
		<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">{#each [0, 1, 2, 3] as i (i)}<div class="skeleton h-20"></div>{/each}</div>
	{:else}
		<ul class="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="The last 7 days">
			{#each TILES as t (t.k)}
				<li class="flex items-center gap-3 rounded-md border border-line bg-raised p-4" data-testid="tile-{t.k}">
					<span class="grid size-10 shrink-0 place-items-center rounded-full bg-sunken text-muted"><t.I size={20} aria-hidden="true" /></span>
					<span><span class="block text-2xl font-semibold tabular-nums">{tiles?.[t.k] ?? 0}</span><span class="text-sm text-muted">{t.text}</span></span>
				</li>
			{/each}
		</ul>

		<div class="grid gap-4 lg:grid-cols-2">
			<ChartCard
				id="summary-status"
				title="Status overview"
				description="Work items in each status category."
				columns={['Category', 'Items', 'Share']}
				rows={cats.map((c) => [c.name, c.count, percent(c.count, items.length)])}
				empty={!items.length}
				emptyText="No work items yet."
			>
				<Donut slices={cats} colors={CAT_COLORS} label="Work items per status category" />
			</ChartCard>

			<section class="rounded-md border border-line bg-raised p-4" aria-labelledby="sum-activity" data-testid="summary-activity">
				<h2 id="sum-activity" class="text-md font-semibold">Recent activity</h2>
				<p class="mb-2 text-sm text-muted">The latest changes in the last 14 days.</p>
				{#if failed}
					<p class="text-sm text-muted">Could not load the activity. Try the Reports tab.</p>
				{:else if !history}
					<p class="text-sm text-muted" role="status">Loading activity{loading ? ` (${loading} items read)` : ''}…</p>
				{:else if !feed.length}
					<p class="text-sm text-muted">Nothing changed in the last 14 days.</p>
				{:else}
					<ol class="flex max-h-80 flex-col gap-2 overflow-auto">
						{#each feed as a, i (i)}
							{@const it = byId.get(a.itemId)!}
							<li class="flex items-start gap-2 text-sm">
								<TypeIcon type={it.type} label={false} />
								<span class="min-w-0 flex-1">
									<a class="font-semibold text-link hover:underline" href={`/s/${ctx.key}/item/${it.number}`}><ItemKey itemKey={it.key} /> {it.title}</a>
									{activityText(a)}
									<span class="block text-xs text-muted"><time datetime={a.at} title={new Date(a.at).toLocaleString()}>{when(a.at)}</time></span>
								</span>
							</li>
						{/each}
					</ol>
				{/if}
			</section>

			<ChartCard id="summary-priority" title="Priority breakdown" description="Work items per priority." columns={['Priority', 'Items']} rows={prios.map((p) => [p.name, p.count])} empty={!items.length} emptyText="No work items yet.">
				<BarChart label="Work items per priority" series={[{ key: 'n', name: 'Items', color: 'var(--ba-accent)' }]} rows={prios.map((p) => ({ label: p.name, values: { n: p.count } }))} />
			</ChartCard>

			<section class="rounded-md border border-line bg-raised p-4" aria-labelledby="sum-types" data-testid="summary-types">
				<h2 id="sum-types" class="text-md font-semibold">Types of work</h2>
				<p class="mb-2 text-sm text-muted">Share of work items per work type.</p>
				<table class="w-full text-sm">
					<caption class="sr-only">Work items per work type</caption>
					<thead><tr class="text-left text-xs text-muted"><th scope="col" class="py-1 font-semibold">Type</th><th scope="col" class="w-1/2 font-semibold">Share</th></tr></thead>
					<tbody>
						{#each types as t (t.key)}
							<tr>
								<td class="py-1"><span class="flex items-center gap-2"><TypeIcon type={t.key === 'none' ? null : t.name} label={false} />{t.name}</span></td>
								<td>
									<span class="flex items-center gap-2">
										<span class="h-2 flex-1 overflow-hidden rounded-pill bg-sunken" aria-hidden="true"><span class="meter block h-full rounded-pill bg-accent" style:width={percent(t.count, items.length)}></span></span>
										<span class="w-16 text-right tabular-nums">{percent(t.count, items.length)} ({t.count})</span>
									</span>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</section>

			<section class="rounded-md border border-line bg-raised p-4" aria-labelledby="sum-load" data-testid="summary-workload">
				<h2 id="sum-load" class="text-md font-semibold">Team workload</h2>
				<p class="mb-2 text-sm text-muted">Share of work items per assignee. An item with two assignees counts for both.</p>
				<table class="w-full text-sm">
					<caption class="sr-only">Work items per assignee</caption>
					<thead><tr class="text-left text-xs text-muted"><th scope="col" class="py-1 font-semibold">Assignee</th><th scope="col" class="w-1/2 font-semibold">Share</th></tr></thead>
					<tbody>
						{#each load as r (r.login ?? '')}
							<tr>
								<td class="py-1">{nameOfUser(r.login)}</td>
								<td>
									<span class="flex items-center gap-2">
										<span class="h-2 flex-1 overflow-hidden rounded-pill bg-sunken" aria-hidden="true"><span class="meter block h-full rounded-pill bg-accent" style:width={percent(r.total, items.length)}></span></span>
										<span class="w-16 text-right tabular-nums">{percent(r.total, items.length)} ({r.total})</span>
									</span>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</section>

			<section class="rounded-md border border-line bg-raised p-4" aria-labelledby="sum-epics" data-testid="summary-epics">
				<h2 id="sum-epics" class="text-md font-semibold">Epic progress</h2>
				<p class="mb-2 text-sm text-muted">Done of all child work items for each epic.</p>
				{#if !epics.length}
					<p class="text-sm text-muted">No epics yet.</p>
				{:else}
					<ul class="flex max-h-80 flex-col gap-3 overflow-auto">
						{#each epics as e (e.id)}
							<li class="text-sm">
								<a class="flex items-center gap-2 hover:underline" href={`/s/${ctx.key}/item/${e.number}`}><TypeIcon type="Epic" label={false} /><ItemKey itemKey={e.key} /><span class="min-w-0 flex-1 truncate">{e.title}</span></a>
								<span class="mt-1 flex items-center gap-2">
									<span
										class="h-2 flex-1 overflow-hidden rounded-pill bg-sunken"
										role="progressbar"
										aria-label={`${e.key} progress`}
										aria-valuemin="0"
										aria-valuemax={e.total}
										aria-valuenow={e.done}
										aria-valuetext={`${e.done} of ${e.total} done`}
									>
										<span class="meter block h-full rounded-pill bg-success" style:width={percent(e.done, e.total)}></span>
									</span>
									<span class="w-24 text-right text-xs text-muted tabular-nums">{e.total ? `${e.done} of ${e.total} done` : 'No children'}</span>
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		</div>
	{/if}
</div>
