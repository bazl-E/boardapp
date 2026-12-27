<!-- S03/S04: create a space. Owner, repos, name, key, template, then the creation steps. -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { api, ApiRequestError } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { KEY_RE, suggestKey } from '#lib/board.js';
	import { ui } from '#lib/ui.svelte.js';
	import { BUILT_IN_TEMPLATES } from '@boardapp/shared/templates';
	import { Bug, Check, CircleAlert, Kanban, LayoutTemplate, LoaderCircle, Lock, Repeat } from '@lucide/svelte';

	const qc = useQueryClient();
	let owner = $state('');
	let repoIds = $state<string[]>([]);
	let name = $state('');
	let key = $state('');
	let keyTouched = $state(false);
	// Built-in and saved templates (PLATFORM round 4). The built-ins show even before the list loads.
	const templates = createQuery(() => ({ queryKey: ['space-templates'], queryFn: () => api('GET /me/space-templates') }));
	const allTemplates = $derived(templates.data?.templates ?? BUILT_IN_TEMPLATES);
	const ICONS: Record<string, typeof Repeat> = { 'builtin:scrum': Repeat, 'builtin:kanban': Kanban, 'builtin:bugs': Bug };
	let templateId = $state('builtin:scrum');
	/** Plain Scrum and Kanban take the original create path (the Worker's defaults match these templates). */
	const LEGACY = ['builtin:scrum', 'builtin:kanban'];
	const template = $derived(allTemplates.find((t) => t.id === templateId)?.body.boardType ?? 'scrum');
	let repoQ = $state('');
	let phase = $state<'form' | 'running' | 'done' | 'failed'>('form');
	let error = $state('');
	let resumeId = $state<string | undefined>();

	const STEP_NAMES = [
		'Create the GitHub Project',
		'Link the repositories',
		'Set up the Status field',
		'Add Priority, Sprint, Story points and Due date fields',
		'Write the space settings',
		'Save the space'
	];
	let steps = $state<{ step: string; status: 'done' | 'skipped' | 'failed' | 'pending'; detail?: string }[]>([]);
	let tick = $state(0);

	// Signed in with chosen repositories, GitHub gives no access to the Projects of a personal account.
	const owners = $derived([ui.me?.access.chosenRepos ? null : ui.me?.user.login, ...(ui.me?.orgs ?? []).filter((o) => !o.blocksApp).map((o) => o.login)].filter(Boolean) as string[]);
	$effect(() => {
		if (!owner && owners[0]) owner = owners[0];
	});
	const repos = createQuery(() => ({
		queryKey: ['repos', owner],
		queryFn: () => api('GET /repos', { query: { owner } }),
		enabled: !!owner
	}));
	const shown = $derived((repos.data?.repos ?? []).filter((r) => r.name.toLowerCase().includes(repoQ.toLowerCase())));
	$effect(() => {
		if (!keyTouched) key = suggestKey(name);
	});
	const keyValid = $derived(KEY_RE.test(key));
	const canSubmit = $derived(!!owner && repoIds.length > 0 && name.trim().length > 0 && keyValid);

	/** The Worker refuses more than 10 repos when creating a space (REV-24). */
	const MAX_REPOS = 10;
	function toggleRepo(id: string) {
		if (!repoIds.includes(id) && repoIds.length >= MAX_REPOS) return;
		repoIds = repoIds.includes(id) ? repoIds.filter((x) => x !== id) : [...repoIds, id];
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!canSubmit) return;
		phase = 'running';
		error = '';
		steps = STEP_NAMES.map((step) => ({ step, status: 'pending' }));
		tick = 0;
		const timer = setInterval(() => (tick = Math.min(tick + 1, STEP_NAMES.length - 1)), 700);
		try {
			const res = await api('POST /spaces', { body: { name: name.trim(), key, owner, repoIds, template, templateId: LEGACY.includes(templateId) ? undefined : templateId, spaceId: resumeId } });
			clearInterval(timer);
			steps = res.steps;
			resumeId = res.spaceId;
			if (res.space) {
				phase = 'done';
				await qc.invalidateQueries({ queryKey: qk.spaces });
				setTimeout(() => goto(`/s/${res.space!.key}/${template === 'scrum' ? 'backlog' : 'board'}`), 900);
			} else {
				phase = 'failed';
				error = res.steps.find((s) => s.status === 'failed')?.detail ?? 'A step did not finish.';
			}
		} catch (err) {
			clearInterval(timer);
			phase = 'failed';
			// REV-23: a key another space already uses is a 409 with details.key.
			const keyTaken = err instanceof ApiRequestError && err.status === 409 && !!(err.details as { key?: unknown } | undefined)?.key;
			error = keyTaken ? 'That key is already used by another space' : (err as Error).message;
			steps = steps.map((s, i) => (i < tick ? { ...s, status: 'done' } : i === tick ? { ...s, status: 'failed' } : s));
		}
	}
</script>

<svelte:head><title>Create a space · boardapp</title></svelte:head>

<main class="mx-auto w-full max-w-2xl overflow-auto p-6 max-sm:p-4">
	<h1 class="mb-1 text-xl">Create a space</h1>
	<p class="mb-6 text-muted">A space is a GitHub Project with a board, a backlog and sprints for the repositories you pick.</p>

	{#if phase === 'form'}
		<form class="flex flex-col gap-6" onsubmit={submit}>
			<section>
				<h2 class="mb-2 text-md">1. Where the work lives</h2>
				<label class="mb-3 block">
					<span class="field-label">Owner (you or an organisation)</span>
					<select class="input" bind:value={owner} onchange={() => (repoIds = [])}>
						{#each owners as o (o)}<option value={o}>{o}</option>{/each}
					</select>
				</label>
				<span class="field-label">Repositories (pick one or more)</span>
				<input class="input mb-2" placeholder="Filter repositories" aria-label="Filter repositories" bind:value={repoQ} />
				<div class="max-h-60 overflow-auto rounded-sm border border-line">
					{#if repos.isPending}
						<div class="p-3"><div class="skeleton h-6"></div></div>
					{:else if repos.isError}
						<div class="p-3 text-sm text-danger-text">Could not load repositories. <button type="button" class="underline" onclick={() => repos.refetch()}>Try again</button></div>
					{:else}
						{#each shown as r (r.id)}
							{@const ro = r.viewerPermission === 'READ'}
							<label class="flex items-center gap-2 border-b border-line px-3 py-2 last:border-0 {ro ? 'text-disabled' : 'hover:bg-hover'}">
								<input type="checkbox" checked={repoIds.includes(r.id)} disabled={ro || (repoIds.length >= MAX_REPOS && !repoIds.includes(r.id))} onchange={() => toggleRepo(r.id)} />
								<span class="flex-1 truncate">{r.fullName}</span>
								{#if r.private}<Lock size={14} aria-label="Private" />{/if}
								{#if ro}<span class="text-xs">read only</span>{/if}
							</label>
						{:else}
							<p class="p-3 text-sm text-muted">No repositories match.</p>
						{/each}
					{/if}
				</div>
				{#if repoIds.length >= MAX_REPOS}<p class="mt-1 text-sm text-muted" role="status">Up to {MAX_REPOS} repositories; add more later in settings.</p>{/if}
			</section>

			<section>
				<h2 class="mb-2 text-md">2. Name and key</h2>
				<div class="grid grid-cols-[1fr_10rem] gap-3 max-sm:grid-cols-1">
					<label>
						<span class="field-label">Space name</span>
						<input class="input" bind:value={name} placeholder="Mobile app" />
					</label>
					<label>
						<span class="field-label">Key</span>
						<input
							class="input font-mono uppercase"
							bind:value={key}
							oninput={() => {
								keyTouched = true;
								key = key.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
							}}
							aria-invalid={!!key && !keyValid}
							aria-describedby="key-help"
						/>
					</label>
				</div>
				<p id="key-help" class="mt-1 text-sm {key && !keyValid ? 'text-danger-text' : 'text-muted'}">
					2 to 10 capital letters or digits, starting with a letter. Work items get keys like {key || 'KEY'}-12.
				</p>
			</section>

			<section>
				<h2 class="mb-2 text-md">3. How you work</h2>
				<div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1" role="radiogroup" aria-label="Template">
					{#each allTemplates as o (o.id)}
						{@const I = ICONS[o.id] ?? LayoutTemplate}
						<button
							type="button"
							role="radio"
							aria-checked={templateId === o.id}
							class="flex flex-col items-start gap-1 rounded-md border p-4 text-left {templateId === o.id ? 'border-accent bg-selected' : 'border-line hover:bg-hover'}"
							onclick={() => (templateId = o.id)}
						>
							<I size={20} class="text-link" />
							<span class="font-semibold">{o.name}</span>
							<span class="text-sm text-muted">{o.description || (o.body.boardType === 'scrum' ? 'Your saved scrum setup.' : 'Your saved kanban setup.')}</span>
							{#if !o.builtIn}<span class="text-xs text-muted">Saved template · {o.body.statuses.length} statuses</span>{/if}
						</button>
					{/each}
				</div>
			</section>

			<div class="flex justify-end gap-2">
				<a class="btn btn-subtle" href="/spaces">Cancel</a>
				<button class="btn btn-primary" disabled={!canSubmit}>Create space</button>
			</div>
		</form>
	{:else}
		<section class="rounded-md border border-line p-5" aria-live="polite">
			<h2 class="mb-4 text-md">{phase === 'done' ? 'Your space is ready' : phase === 'failed' ? 'Space creation stopped' : `Setting up ${name}…`}</h2>
			<ol class="flex flex-col gap-3">
				{#each steps as s, i (s.step)}
					{@const st = phase === 'running' ? (i < tick ? 'done' : i === tick ? 'running' : 'pending') : s.status}
					<li class="flex items-center gap-3">
						<span class="flex size-6 items-center justify-center rounded-pill {st === 'done' ? 'bg-success text-on-accent' : st === 'failed' ? 'bg-danger text-on-danger' : 'bg-sunken text-muted'}">
							{#if st === 'done'}<Check size={14} />{:else if st === 'failed'}<CircleAlert size={14} />{:else if st === 'running'}<LoaderCircle size={14} class="animate-spin" />{:else}{i + 1}{/if}
						</span>
						<span class={st === 'pending' ? 'text-muted' : ''}>{s.step}</span>
						{#if s.status === 'skipped'}<span class="text-sm text-muted">(skipped)</span>{/if}
					</li>
				{/each}
			</ol>
			{#if phase === 'failed'}
				<p class="mt-4 text-danger-text" role="alert">{error}</p>
				<div class="mt-4 flex gap-2">
					<button class="btn btn-primary" onclick={() => submit(new SubmitEvent('submit'))}>Try again</button>
					<button class="btn btn-subtle" onclick={() => (phase = 'form')}>Back to the form</button>
				</div>
			{/if}
		</section>
	{/if}
</main>
