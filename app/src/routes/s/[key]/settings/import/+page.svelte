<!-- Space settings: import work items from a CSV export of another tracker. The file is read in this browser and
     items are created through our API only (GitHub issues). Throttled, with progress and a log that lets a
     stopped import resume without duplicates. -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import SettingsTabs from '#lib/settings/SettingsTabs.svelte';
	import { assigneeValues, buildRows, emptyLog, guessMapping, parseCsv, rowId, TARGETS, type ImportLog, type ImportRow, type Mapping, type Target } from '#lib/settings/csvImport.js';
	import { Lock } from '@lucide/svelte';

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const sid = $derived(space.id);
	const canWrite = $derived(ctx.canWrite);
	const types = createQuery(() => ({ queryKey: qk.workTypes(sid), queryFn: () => api('GET /spaces/:sid/work-types', { params: { sid } }), enabled: !!sid }));

	let fileName = $state('');
	let table = $state<string[][]>([]);
	let mapping = $state<Mapping>({});
	let users = $state<Record<string, string>>({});
	let repo = $state('');
	const headers = $derived(table[0] ?? []);
	const people = $derived(assigneeValues(table, mapping));
	const rows = $derived<ImportRow[]>(
		table.length > 1
			? buildRows(table, mapping, { statuses: space.statuses, priorities: space.priorities, types: (types.data?.workTypes ?? []).map((t) => t.name), users })
			: []
	);
	const ready = $derived(rows.length > 0 && mapping.summary?.[0] !== undefined);

	const logKey = $derived(`boardapp-import:${sid}:${fileName}`);
	let log = $state<ImportLog>(emptyLog());
	function readLog() {
		try {
			log = JSON.parse(localStorage.getItem(logKey) ?? '') as ImportLog;
		} catch {
			log = emptyLog();
		}
	}
	function writeLog() {
		try {
			localStorage.setItem(logKey, JSON.stringify(log));
		} catch {
			/* storage blocked: the import still runs, it just cannot resume */
		}
	}

	async function onFile(e: Event) {
		const f = (e.currentTarget as HTMLInputElement).files?.[0];
		if (!f) return;
		fileName = f.name;
		table = parseCsv(await f.text());
		mapping = guessMapping(table[0] ?? []);
		users = {};
		repo = space.config.defaultRepo || space.repos[0]?.id || '';
		readLog();
	}
	function setMap(t: Target, v: string) {
		mapping = { ...mapping, [t]: v === '' ? undefined : t === 'labels' ? [Number(v)] : [Number(v)] };
	}

	let running = $state(false);
	let stopAsked = $state(false);
	let progress = $state({ done: 0, failed: 0, total: 0 });
	let messages = $state<string[]>([]);
	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
	/** Rows an earlier run already imported, and rows still to go (rows without a summary are never imported). */
	const started = $derived(Object.keys(log.done).length > 0);
	const remaining = $derived(rows.filter((r) => !r.problems.includes('No summary') && !log.done[rowId(r)]).length);
	const startLabel = $derived(!started ? `Import ${rows.length} items` : remaining ? `Resume import (${remaining} left)` : 'All rows imported');

	async function start() {
		running = true;
		stopAsked = false;
		messages = [];
		const todo = rows.filter((r) => !r.problems.includes('No summary'));
		progress = { done: todo.filter((r) => log.done[rowId(r)]).length, failed: 0, total: todo.length };
		for (const [i, r] of todo.entries()) {
			if (stopAsked) break;
			const id = rowId(r);
			if (log.done[id]) continue;
			// The same request id on a retry finds the issue created by an earlier attempt instead of a duplicate.
			const clientRequestId = (log.pending[id] ??= crypto.randomUUID());
			writeLog();
			const parentId = r.parentKey ? (log.done[r.parentKey]?.id ?? null) : null;
			const fields = [
				...(r.statusId ? [{ field: 'status' as const, value: r.statusId }] : []),
				...(r.priorityId ? [{ field: 'priority' as const, value: r.priorityId }] : []),
				...(r.points !== null ? [{ field: 'points' as const, value: r.points }] : [])
			];
			const body = [r.body, r.key ? `Imported from ${r.key}.` : ''].filter(Boolean).join('\n\n');
			try {
				const item = await api('POST /spaces/:sid/items', {
					params: { sid },
					body: { repo, type: r.type, title: r.title, body, fields, labels: r.labels, assignees: r.assignees, parentId, clientRequestId }
				});
				log.done[id] = { id: item.id, key: item.key };
				delete log.pending[id];
				writeLog();
				progress.done++;
			} catch (e) {
				progress.failed++;
				messages = [...messages, `Line ${r.line}${r.key ? ` (${r.key})` : ''}: ${(e as Error).message}`];
				if ((e as { status?: number }).status === 429 || (e as { status?: number }).status === 403) {
					messages = [...messages, 'GitHub asked us to slow down. Stopped; start again later to resume.'];
					break;
				}
			}
			// Throttle: GitHub's secondary rate limits dislike bursts of issue creation.
			await sleep((i + 1) % 10 === 0 ? 3000 : 400);
		}
		running = false;
		await qc.invalidateQueries({ queryKey: qk.items(sid) });
	}
	function forget() {
		try {
			localStorage.removeItem(logKey);
		} catch {
			/* nothing to forget */
		}
		log = emptyLog();
	}
</script>

<svelte:head><title>Import · {space.name} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pb-16 max-sm:px-4">
	<SettingsTabs spaceKey={ctx.key} />
	<div class="settings-head">
		<h1>Import from CSV</h1>
		<p class="settings-desc">Turn rows of a CSV export into GitHub issues in this space.</p>
	</div>
	{#if !canWrite}
		<p class="mb-4 flex items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text" role="status"><Lock size={14} /> You need write access to import.</p>
	{/if}
	<p class="mb-4 max-w-2xl text-sm text-muted">
		Bring work over from a CSV export of your previous tracker (columns such as Summary, Issue key, Status). The file is read in this browser
		and each row becomes a GitHub issue in this space. Nothing is sent anywhere else.
	</p>

	<label class="mb-4 block max-w-md">
		<span class="field-label">CSV file</span>
		<input type="file" accept=".csv,text/csv" class="input" onchange={onFile} disabled={!canWrite || running} />
	</label>

	{#if headers.length}
		<section class="mb-6 max-w-2xl" aria-labelledby="im-map">
			<h2 id="im-map" class="mb-2 text-base font-semibold">Columns</h2>
			<div class="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
				{#each TARGETS as t (t.id)}
					<label class="block">
						<span class="field-label">{t.label}</span>
						<select class="input h-8" value={mapping[t.id]?.[0] ?? ''} onchange={(e) => setMap(t.id, e.currentTarget.value)} disabled={running}>
							<option value="">{t.required ? 'Choose a column' : 'Not imported'}</option>
							{#each headers as h, i (i)}<option value={i}>{h}</option>{/each}
						</select>
					</label>
				{/each}
				<label class="block">
					<span class="field-label">Repository</span>
					<select class="input h-8" bind:value={repo} disabled={running}>{#each space.repos as r (r.id)}<option value={r.id}>{r.fullName}</option>{/each}</select>
				</label>
			</div>
		</section>

		{#if people.length}
			<section class="mb-6 max-w-2xl" aria-labelledby="im-users">
				<h2 id="im-users" class="mb-2 text-base font-semibold">People</h2>
				<p class="mb-2 text-sm text-muted">Type the GitHub login for each assignee in the file. Leave empty to import unassigned.</p>
				<ul class="flex flex-col gap-1">
					{#each people as p (p)}
						<li class="flex items-center gap-2 text-sm">
							<span class="w-48 truncate">{p}</span>
							<input class="input h-8 w-56" aria-label={`GitHub login for ${p}`} value={users[p] ?? ''} oninput={(e) => (users = { ...users, [p]: e.currentTarget.value.trim().replace(/^@/, '') })} disabled={running} />
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<section class="mb-6" aria-labelledby="im-preview">
			<h2 id="im-preview" class="mb-2 text-base font-semibold">Preview ({rows.length} rows)</h2>
			<div class="overflow-x-auto">
				<table class="text-sm" aria-label="Import preview">
					<thead><tr class="border-b border-line text-left text-xs text-muted"><th class="px-2 py-1">Key</th><th class="px-2">Summary</th><th class="px-2">Type</th><th class="px-2">Status</th><th class="px-2">Assignee</th><th class="px-2">Parent</th><th class="px-2">Notes</th></tr></thead>
					<tbody>
						{#each rows.slice(0, 50) as r (r.line)}
							<tr class="border-b border-line">
								<td class="px-2 py-1">{r.key ?? ''}</td>
								<td class="px-2">{r.title}</td>
								<td class="px-2">{r.type ?? ''}</td>
								<td class="px-2">{space.statuses.find((s) => s.id === r.statusId)?.name ?? ''}</td>
								<td class="px-2">{r.assignees.join(', ')}</td>
								<td class="px-2">{r.parentKey ?? ''}</td>
								<td class="px-2 text-xs {r.problems.length ? 'text-warning-text' : 'text-muted'}">{log.done[rowId(r)] ? `Imported as ${log.done[rowId(r)]!.key}` : r.problems.join('; ')}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</section>

		<div class="flex flex-wrap items-center gap-2">
			{#if running}
				<button class="btn btn-secondary" onclick={() => (stopAsked = true)}>Stop</button>
			{:else}
				<button class="btn btn-primary" disabled={!ready || !canWrite || !repo || (started && !remaining)} onclick={start}>{startLabel}</button>
				{#if started}<button class="btn btn-subtle" onclick={forget}>Forget the earlier run</button>{/if}
			{/if}
			{#if progress.total}
				<span role="status" class="text-sm">{progress.done} of {progress.total} imported{progress.failed ? `, ${progress.failed} failed` : ''}</span>
				<progress class="w-48" max={progress.total} value={progress.done} aria-label="Import progress"></progress>
			{/if}
		</div>
		{#if messages.length}
			<ul class="mt-3 max-w-2xl rounded-sm bg-danger-subtle px-3 py-2 text-sm text-danger-text" aria-label="Import problems">{#each messages as m, i (i)}<li>{m}</li>{/each}</ul>
		{/if}
	{/if}
</div>
