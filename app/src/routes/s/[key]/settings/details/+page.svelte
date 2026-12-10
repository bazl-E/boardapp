<!-- Space settings: details (name, key, description, colour), linked repositories, agile feature toggles, tab order
     and visibility, and removing the space from the app. Admin only. -->
<script lang="ts">
	import type { SpaceConfig } from '@boardapp/shared';
	import { useQueryClient } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { api } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { getSpaceCtx } from '#lib/ui.svelte.js';
	import { toast, toastError } from '#lib/toast.svelte.js';
	import SettingsTabs from '#lib/settings/SettingsTabs.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import SaveAsTemplate from '#lib/settings/SaveAsTemplate.svelte';
	import WorkingDaysSummary from '#lib/settings/WorkingDaysSummary.svelte';
	import SpaceRepos from '#lib/settings/SpaceRepos.svelte';
	import { availableTabs, cleanLabels, OPTIONAL_TABS, TAB_IDS, TAB_LABEL_MAX, tabLabel, TAB_LABELS, type TabId } from '#lib/settings/tabs.js';
	import { ArrowDown, ArrowUp, Lock, Plus, X } from '@lucide/svelte';

	const COLORS = ['blue', 'green', 'teal', 'purple', 'pink', 'red', 'orange', 'yellow', 'gray'];
	const FEATURES = [
		{ id: 'backlog', label: 'Backlog', hint: 'Plan work in a list before it reaches the board.' },
		{ id: 'sprints', label: 'Sprints', hint: 'Time-boxed iterations on scrum boards.' },
		{ id: 'estimation', label: 'Estimation', hint: 'Story points on items, cards and sprint totals.' },
		{ id: 'releases', label: 'Releases', hint: 'Fix versions (GitHub milestones).' },
		{ id: 'components', label: 'Components', hint: 'Group work by part of the product.' },
		{ id: 'standups', label: 'Stand-ups', hint: 'A Stand-up button on the board that walks through the team one person at a time. Off unless turned on.' }
	] as const;
	type Features = NonNullable<SpaceConfig['features']>;

	const ctx = getSpaceCtx();
	const qc = useQueryClient();
	const space = $derived(ctx.space!);
	const admin = $derived(ctx.isAdmin);
	const sid = $derived(space.id);

	let name = $state('');
	let key = $state('');
	let description = $state('');
	let color = $state('blue');
	let features = $state<Features>({});
	let order = $state<TabId[]>([]);
	let hidden = $state<string[]>([]);
	let added = $state<string[]>([]);
	let defaultTabId = $state<TabId>('board');
	let labels = $state<Record<string, string>>({});
	let dirty = $state(false);
	let saving = $state(false);
	let loadedFrom: SpaceConfig | null = null;
	function load() {
		const c = space.config;
		name = c.name;
		key = c.key;
		description = c.description ?? '';
		color = c.color ?? 'blue';
		features = { ...(c.features ?? {}) };
		const saved = (c.tabs?.order ?? []).filter((t): t is TabId => (TAB_IDS as readonly string[]).includes(t));
		// Summary leads while the saved order does not name it (as visibleTabs shows it).
		const lead: TabId[] = saved.includes('summary') ? [] : ['summary'];
		order = [...lead, ...saved, ...TAB_IDS.filter((t) => !saved.includes(t) && !lead.includes(t))];
		hidden = [...(c.tabs?.hidden ?? [])];
		added = [...(c.tabs?.added ?? [])];
		defaultTabId = (TAB_IDS as readonly string[]).includes(c.tabs?.default ?? '') ? (c.tabs!.default as TabId) : 'board';
		labels = Object.fromEntries(TAB_IDS.map((t) => [t, tabLabel(c, t)]));
		dirty = false;
		loadedFrom = c;
	}
	$effect(() => {
		if (space.config !== loadedFrom && !dirty) load();
	});
	const touch = () => (dirty = true);
	// "Rename space" in the space title menu links here with ?focus=name.
	let nameEl = $state<HTMLInputElement>();
	$effect(() => {
		if (page.url.searchParams.get('focus') === 'name' && nameEl && admin) tick().then(() => (nameEl?.focus(), nameEl?.select()));
	});
	const keyOk = $derived(/^[A-Z][A-Z0-9]{1,9}$/.test(key));
	const problems = $derived([...(name.trim() ? [] : ['The space needs a name.']), ...(keyOk ? [] : ['The key is 2 to 10 capital letters or digits, starting with a letter.'])]);
	// Stand-ups are off unless turned on; the other features are on unless turned off.
	const on = (f: keyof Features) => (f === 'standups' ? features[f] === true : features[f] !== false);
	function toggleFeature(f: keyof Features) {
		features = { ...features, [f]: !on(f) };
		touch();
	}
	function moveTab(i: number, d: number) {
		const j = i + d;
		if (j < 0 || j >= order.length || d === 0) return;
		const next = [...order];
		[next[i], next[j]] = [next[j]!, next[i]!];
		order = next;
		touch();
	}
	function toggleHidden(t: TabId) {
		hidden = hidden.includes(t) ? hidden.filter((x) => x !== t) : [...hidden, t];
		touch();
	}
	const allowed = $derived(new Set(availableTabs({ ...space.config, features, tabs: { order, hidden, added } })));
	// Optional tabs (Archived items, Attachments) list only once added; the rest always list.
	const listed = $derived(order.filter((t) => !OPTIONAL_TABS.includes(t) || added.includes(t)));
	const addable = $derived(OPTIONAL_TABS.filter((t) => !added.includes(t)));
	/** Move a listed tab one place among the listed tabs (unlisted optional tabs keep their place in `order`). */
	function moveListed(i: number, d: number) {
		const a = listed[i];
		const b = listed[i + d];
		if (!a || !b) return;
		moveTab(order.indexOf(a), order.indexOf(b) - order.indexOf(a));
	}
	function addTab(t: TabId) {
		added = [...added, t];
		hidden = hidden.filter((x) => x !== t);
		touch();
	}
	function removeTab(t: TabId) {
		added = added.filter((x) => x !== t);
		if (defaultTabId === t) defaultTabId = 'board';
		touch();
	}
	function setDefault(t: TabId) {
		defaultTabId = t;
		hidden = hidden.filter((x) => x !== t);
		touch();
	}
	function tabsPatch(): NonNullable<SpaceConfig['tabs']> {
		const named = cleanLabels(labels, { ...space.config, features });
		const def = defaultTabId !== 'board' && allowed.has(defaultTabId) && !hidden.includes(defaultTabId) ? defaultTabId : undefined;
		return { order, hidden, ...(added.length ? { added } : {}), ...(def ? { default: def } : {}), ...(Object.keys(named).length ? { labels: named } : {}) };
	}

	async function save() {
		saving = true;
		const keyChanged = key !== space.config.key;
		try {
			const patch: Partial<SpaceConfig> = { name: name.trim(), key, description: description.trim(), color, features, tabs: tabsPatch() };
			await api('PATCH /spaces/:sid/config', { params: { sid }, body: { rev: space.config.rev, patch } });
			dirty = false;
			await Promise.all([qc.invalidateQueries({ queryKey: qk.space(sid) }), qc.invalidateQueries({ queryKey: qk.spaces })]);
			toast('Space details saved', 'success');
			if (keyChanged) {
				await qc.invalidateQueries({ queryKey: qk.items(sid) });
				await goto(`/s/${key}/settings/details`, { replace: true });
			}
		} catch (e) {
			toastError(e, 'Could not save the space details');
		} finally {
			saving = false;
		}
	}

	/* remove from the app */
	let removing = $state(false);
	let typed = $state('');
	let busy = $state(false);
	async function remove() {
		busy = true;
		try {
			await api('DELETE /spaces/:sid', { params: { sid } });
			await qc.invalidateQueries({ queryKey: qk.spaces });
			toast(`${space.name} was removed from the app`, 'success');
			await goto('/spaces');
		} catch (e) {
			toastError(e, 'Could not remove the space');
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Details · {space.name} · boardapp</title></svelte:head>

<div class="min-h-0 flex-1 overflow-auto px-6 pb-16 max-sm:px-4">
	<SettingsTabs spaceKey={ctx.key} />
	<div class="settings-head" class:pinned={dirty}>
		<h1>Details</h1>
		<p class="settings-desc">The space name, key and description, its repositories, which features it uses, and which tabs it shows.</p>
		{#if admin}
			<span class="settings-actions">
				{#if dirty}<span class="text-sm text-muted">Unsaved changes</span><button class="btn btn-subtle" onclick={load}>Discard</button>{/if}
				<button class="btn btn-primary" disabled={!dirty || saving || problems.length > 0} onclick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
			</span>
		{/if}
	</div>
	{#if !admin}
		<p class="mb-4 flex items-center gap-2 rounded-sm bg-info-subtle px-3 py-2 text-sm text-info-text" role="status"><Lock size={14} /> Only space admins can change the space details.</p>
	{/if}
	{#if problems.length && dirty}
		<ul class="mb-4 rounded-sm bg-danger-subtle px-3 py-2 text-sm text-danger-text" role="alert">{#each problems as p (p)}<li>{p}</li>{/each}</ul>
	{/if}

	<section class="mb-8 flex max-w-xl flex-col gap-3" aria-labelledby="sd-basic">
		<h2 id="sd-basic" class="text-base font-semibold">Space</h2>
		<div>
			<label class="block"><span class="field-label">Name</span><input class="input" bind:this={nameEl} bind:value={name} oninput={touch} disabled={!admin} maxlength="80" aria-describedby="sd-name-hint" /></label>
			<p id="sd-name-hint" class="mt-1 text-xs text-muted">Also renames the space's GitHub Project.</p>
		</div>
		<label class="block">
			<span class="field-label">Key</span>
			<input class="input w-40 uppercase" bind:value={key} oninput={() => ((key = key.toUpperCase()), touch())} disabled={!admin} maxlength="10" />
			<span class="mt-1 block text-xs text-muted">Changes the prefix shown on work item keys (for example {key || 'KEY'}-12). Nothing changes on GitHub.</span>
		</label>
		<label class="block"><span class="field-label">Description</span><textarea class="input min-h-20" bind:value={description} oninput={touch} disabled={!admin} maxlength="500"></textarea></label>
		<fieldset>
			<legend class="field-label">Avatar colour</legend>
			<div class="flex flex-wrap gap-2">
				{#each COLORS as c (c)}
					<label class="flex items-center gap-1 text-sm">
						<input type="radio" name="sd-color" value={c} checked={color === c} disabled={!admin} onchange={() => ((color = c), touch())} />
						<span class="inline-block size-4 rounded-xs space-color-{c}" style={`background: var(--color-${c}-500, ${c})`} aria-hidden="true"></span>
						{c.charAt(0).toUpperCase() + c.slice(1)}
					</label>
				{/each}
			</div>
		</fieldset>
	</section>

	<SpaceRepos {space} {admin} />

	<section class="mb-8 max-w-xl" aria-labelledby="sd-features">
		<h2 id="sd-features" class="mb-2 text-base font-semibold">Features</h2>
		<p class="mb-2 text-sm text-muted">Turning a feature off hides its tab and controls. Data on GitHub is kept.</p>
		<ul class="flex flex-col gap-2">
			{#each FEATURES as f (f.id)}
				<li>
					<label class="flex items-start gap-2 text-sm">
						<input type="checkbox" class="mt-0.5" checked={on(f.id)} disabled={!admin} onchange={() => toggleFeature(f.id)} />
						<span><span class="font-semibold">{f.label}</span><span class="block text-xs text-muted">{f.hint}</span></span>
					</label>
				</li>
			{/each}
		</ul>
	</section>

	<WorkingDaysSummary workingDays={space.config.workingDays} spaceKey={ctx.key} {admin} />

	<section class="mb-8 max-w-xl" aria-labelledby="sd-tabs">
		<h2 id="sd-tabs" class="mb-2 text-base font-semibold">Tabs</h2>
		<p class="mb-2 text-sm text-muted">Name, order and show or hide the space tabs, and pick the tab the space opens on. The board always shows.</p>
		<ol class="flex flex-col gap-1" aria-label="Space tabs">
			{#each listed as t, i (t)}
				<li class="flex flex-wrap items-center gap-2 rounded-md border border-line bg-raised px-2 py-1">
					{#if admin}
						<input
							class="input h-7 min-w-0 flex-1 basis-32 {allowed.has(t) ? '' : 'text-muted line-through'}"
							maxlength={TAB_LABEL_MAX}
							aria-label={`Name of the ${TAB_LABELS[t]} tab`}
							bind:value={labels[t]}
							oninput={touch}
						/>
					{:else}
						<span class="flex-1 text-sm {allowed.has(t) ? '' : 'text-muted line-through'}">{labels[t]}</span>
					{/if}
					{#if !allowed.has(t)}<span class="text-xs text-muted">(feature off)</span>{/if}
					<label class="flex items-center gap-1 text-xs">
						<input type="radio" name="sd-default-tab" checked={defaultTabId === t} disabled={!admin || !allowed.has(t)} onchange={() => setDefault(t)} aria-label={`Open the space on the ${TAB_LABELS[t]} tab`} /> Default
					</label>
					<label class="flex items-center gap-1 text-xs">
						<input type="checkbox" checked={!hidden.includes(t)} disabled={!admin || t === 'board' || defaultTabId === t} onchange={() => toggleHidden(t)} aria-label={`Show ${TAB_LABELS[t]} tab`} /> Show
					</label>
					{#if admin}
						<button class="icon-btn size-7" aria-label={`Move ${TAB_LABELS[t]} tab up`} disabled={i === 0} onclick={() => moveListed(i, -1)}><ArrowUp size={14} /></button>
						<button class="icon-btn size-7" aria-label={`Move ${TAB_LABELS[t]} tab down`} disabled={i === listed.length - 1} onclick={() => moveListed(i, 1)}><ArrowDown size={14} /></button>
						{#if OPTIONAL_TABS.includes(t)}
							<button class="icon-btn size-7" aria-label={`Remove the ${TAB_LABELS[t]} tab`} onclick={() => removeTab(t)}><X size={14} /></button>
						{/if}
					{/if}
				</li>
			{/each}
		</ol>
		{#if admin && addable.length}
			<div class="mt-2 flex flex-wrap gap-2">
				{#each addable as t (t)}
					<button class="btn btn-subtle h-7" onclick={() => addTab(t)}><Plus size={14} />Add the {TAB_LABELS[t]} tab</button>
				{/each}
			</div>
		{/if}
	</section>

	<SaveAsTemplate {sid} spaceName={space.name} />

	{#if admin}
		<section class="max-w-xl" aria-labelledby="sd-danger">
			<h2 id="sd-danger" class="mb-2 text-base font-semibold text-danger-text">Danger zone</h2>
			<div class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-md border border-danger p-4">
				<div class="min-w-0 flex-1 basis-64">
					<p class="font-semibold">Remove from the app</p>
					<p class="text-sm text-muted">Removes this space's settings and app data. The GitHub Project, its fields and every issue stay on GitHub.</p>
				</div>
				<button class="btn btn-danger" onclick={() => ((removing = true), (typed = ''))}>Remove space…</button>
			</div>
		</section>
	{/if}
</div>

{#if removing}
	<Modal open={true} title={`Remove ${space.name}`} width="max-w-md" onclose={() => (removing = false)}>
		<p class="mb-3 text-sm">This removes the board, its settings and your app data for this space. Issues and the Project stay on GitHub. Type the space name to confirm.</p>
		<label class="block"><span class="field-label">Space name</span><input class="input" bind:value={typed} placeholder={space.name} /></label>
		{#snippet footer()}
			<button class="btn btn-danger" disabled={typed.trim() !== space.name || busy} onclick={remove}>{busy ? 'Removing…' : 'Remove space'}</button>
			<button class="btn btn-subtle" onclick={() => (removing = false)}>Cancel</button>
		{/snippet}
	</Modal>
{/if}
