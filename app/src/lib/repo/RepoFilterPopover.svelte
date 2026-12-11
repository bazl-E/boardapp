<!--
	The repository board's Filter menu, laid out like a space board's (lib/filters/FilterPopover.svelte, Basic tab):
	the fields on the left, the values of one field (or all of them) on the right with a search box, a count of the
	loaded cards each value matches, and Clear all. A person or label that is not on a loaded card can still be typed:
	the filter runs on GitHub, so it finds them anyway.
-->
<script lang="ts">
	import type { User } from '@boardapp/shared';
	import Avatar from '#lib/ui/Avatar.svelte';
	import LabelChip from '#lib/ui/LabelChip.svelte';
	import StatusLozenge from '#lib/ui/StatusLozenge.svelte';
	import { CircleSlash, ListFilter, Milestone, X } from '@lucide/svelte';
	import { OWNER_RE } from '@boardapp/shared/repoBoard';
	import { BUCKETS, filterCount, toggleIn, type RepoBucket, type RepoFacet, type RepoFilter } from './board';

	let {
		f,
		set,
		people,
		authors,
		labels,
		milestones,
		counts,
		me
	}: {
		f: RepoFilter;
		set: (next: RepoFilter) => void;
		/** Assignees on the loaded cards, most assigned first. */
		people: User[];
		authors: User[];
		labels: { name: string; color: string }[];
		milestones: string[];
		counts: Record<RepoFacet, Map<string, number>>;
		/** The signed-in person's login. */
		me: string | null;
	} = $props();

	type Field = 'status' | 'assignee' | 'label' | 'milestone' | 'author';
	const FIELDS: [Field, string][] = [
		['status', 'Status'],
		['assignee', 'Assignee'],
		['label', 'Label'],
		['milestone', 'Milestone'],
		['author', 'Author']
	];
	let open = $state(false);
	let current = $state<Field | null>(null);
	let needle = $state('');
	let root: HTMLDivElement | undefined = $state();
	const count = $derived(filterCount(f));
	const patch = (p: Partial<RepoFilter>) => set({ ...f, ...p });
	const n = (facet: RepoFacet, key: string) => counts[facet].get(key.toLowerCase()) ?? 0;
	const hit = (text: string) => !needle || text.toLowerCase().includes(needle.trim().toLowerCase());
	/** A login typed in the search box that no listed person has: offered as its own value. */
	const typed = $derived(needle.trim().replace(/^@/, ''));
	const typedLogin = $derived(OWNER_RE.test(typed) ? typed : null);
	const active = (field: Field) =>
		field === 'status' ? f.statuses.length > 0 : field === 'assignee' ? f.assignees.length > 0 : field === 'label' ? f.labels.length > 0 : field === 'milestone' ? f.milestones.length > 0 : f.authors.length > 0;

	const peopleList = $derived.by(() => {
		const list = [...people];
		for (const login of f.assignees) if (login !== '-' && !list.some((u) => u.login === login)) list.unshift({ login });
		if (me && !list.some((u) => u.login === me)) list.unshift({ login: me });
		return list;
	});
	const authorList = $derived.by(() => {
		const list = [...authors];
		for (const login of f.authors) if (!list.some((u) => u.login === login)) list.unshift({ login });
		return list;
	});
	const labelList = $derived.by(() => {
		const list = [...labels];
		for (const name of f.labels) if (!list.some((l) => l.name === name)) list.unshift({ name, color: '' });
		return list;
	});
	const milestoneList = $derived([...new Set([...f.milestones.filter((m) => m !== '-'), ...milestones])]);

	function onDoc(e: MouseEvent) {
		if (open && root && !root.contains(e.target as Node)) open = false;
	}
	function onKey(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			e.stopPropagation();
			open = false;
			root?.querySelector<HTMLButtonElement>('button')?.focus();
		}
	}
	function pick(field: Field | null) {
		current = field;
		needle = '';
	}
	// Picking a field puts the cursor in its search box.
	let searchEl: HTMLInputElement | undefined = $state();
	$effect(() => {
		if (current && searchEl) searchEl.focus();
	});
	const status = (b: RepoBucket) => ({ id: b, name: BUCKETS.find((x) => x.id === b)!.name, color: '', category: b === 'notplanned' ? ('done' as const) : b === 'inprogress' ? ('inprogress' as const) : b === 'done' ? ('done' as const) : ('todo' as const) });
</script>

<svelte:document onclick={onDoc} onkeydown={onKey} />

{#snippet head(text: string)}<div class="px-3 pt-2 text-xs font-semibold text-muted">{text}</div>{/snippet}
{#snippet tally(c: number)}<span class="ml-auto shrink-0 pl-2 text-xs text-muted tabular-nums" aria-hidden="true" title={`${c} loaded ${c === 1 ? 'card' : 'cards'}`}>{c}</span>{/snippet}
{#snippet person(u: User, on: boolean, toggle: () => void, c: number, label?: string)}
	<label class="menu-item cursor-pointer">
		<input type="checkbox" checked={on} onchange={toggle} aria-label={label ?? u.name ?? u.login} />
		<Avatar user={u} size={18} /><span class="truncate">{label ?? u.name ?? u.login}</span>
		{@render tally(c)}
	</label>
{/snippet}
{#snippet values(id: Field, title: boolean)}
	{#if id === 'status'}
		{#if title}{@render head('Status')}{/if}
		{#each BUCKETS as b (b.id)}
			{#if hit(b.name)}
				<label class="menu-item cursor-pointer">
					<input type="checkbox" checked={f.statuses.includes(b.id)} onchange={() => patch({ statuses: toggleIn(f.statuses, b.id) })} aria-label={b.name} />
					{#if b.id === 'notplanned'}<CircleSlash size={14} class="text-muted" /><span class="truncate">{b.name}</span>{:else}<StatusLozenge status={status(b.id)} />{/if}
					{@render tally(n('statuses', b.id))}
				</label>
			{/if}
		{/each}
	{:else if id === 'assignee'}
		{#if title}{@render head('Assignee')}{/if}
		{#if hit('Unassigned')}{@render person({ login: '' }, f.assignees.includes('-'), () => patch({ assignees: toggleIn(f.assignees, '-') }), n('assignees', '-'), 'Unassigned')}{/if}
		{#each peopleList.filter((u) => hit(u.name ?? u.login) || hit(u.login)) as u (u.login)}
			{@render person(u, f.assignees.includes(u.login), () => patch({ assignees: toggleIn(f.assignees, u.login) }), n('assignees', u.login), u.login === me ? `${u.login} (you)` : undefined)}
		{/each}
		{#if !title && typedLogin && !peopleList.some((u) => u.login.toLowerCase() === typedLogin.toLowerCase())}
			<button class="menu-item w-full" onclick={() => (patch({ assignees: [...f.assignees, typedLogin] }), (needle = ''))}><Avatar user={{ login: typedLogin }} size={18} /> Assigned to @{typedLogin}</button>
		{/if}
	{:else if id === 'label'}
		{#if title}{@render head('Label')}{/if}
		{#each labelList.filter((l) => hit(l.name)) as l (l.name)}
			<label class="menu-item cursor-pointer">
				<input type="checkbox" checked={f.labels.includes(l.name)} onchange={() => patch({ labels: toggleIn(f.labels, l.name) })} aria-label={l.name} />
				<span class="min-w-0 truncate"><LabelChip label={l} /></span>
				{@render tally(n('labels', l.name))}
			</label>
		{:else}
			{#if !title}<p class="px-3 py-2 text-sm text-muted">{needle ? 'No label matches.' : 'This repository has no labels.'}</p>{/if}
		{/each}
		{#if !title && needle.trim() && !labelList.some((l) => l.name.toLowerCase() === needle.trim().toLowerCase())}
			<button class="menu-item w-full" onclick={() => (patch({ labels: [...f.labels, needle.trim()] }), (needle = ''))}>Label "{needle.trim()}"</button>
		{/if}
	{:else if id === 'milestone'}
		{#if title}{@render head('Milestone')}{/if}
		{#if hit('No milestone')}
			<label class="menu-item cursor-pointer">
				<input type="checkbox" checked={f.milestones.includes('-')} onchange={() => patch({ milestones: toggleIn(f.milestones, '-') })} aria-label="No milestone" />
				<span class="truncate">No milestone</span>
				{@render tally(n('milestones', '-'))}
			</label>
		{/if}
		{#each milestoneList.filter((m) => hit(m)) as m (m)}
			<label class="menu-item cursor-pointer">
				<input type="checkbox" checked={f.milestones.includes(m)} onchange={() => patch({ milestones: toggleIn(f.milestones, m) })} aria-label={m} />
				<Milestone size={14} class="shrink-0 text-muted" /><span class="truncate">{m}</span>
				{@render tally(n('milestones', m))}
			</label>
		{/each}
	{:else}
		{#if title}{@render head('Author')}{/if}
		{#each authorList.filter((u) => hit(u.name ?? u.login) || hit(u.login)) as u (u.login)}
			{@render person(u, f.authors.includes(u.login), () => patch({ authors: toggleIn(f.authors, u.login) }), n('authors', u.login), u.login === me ? `${u.login} (you)` : undefined)}
		{/each}
		{#if !title && typedLogin && !authorList.some((u) => u.login.toLowerCase() === typedLogin.toLowerCase())}
			<button class="menu-item w-full" onclick={() => (patch({ authors: [...f.authors, typedLogin] }), (needle = ''))}><Avatar user={{ login: typedLogin }} size={18} /> Opened by @{typedLogin}</button>
		{/if}
	{/if}
{/snippet}

<div class="relative" bind:this={root}>
	<button type="button" class="btn btn-sm {count ? 'bg-selected text-link' : 'btn-subtle'}" aria-haspopup="dialog" aria-expanded={open} onclick={() => (open = !open)}>
		<ListFilter size={14} /> Filter{count ? ` (${count})` : ''}
	</button>
	{#if open}
		<div role="dialog" aria-label="Filter" class="motion-pop z-dropdown absolute top-full left-0 mt-1 flex w-[min(520px,calc(100vw-24px))] flex-col rounded-md border border-line bg-raised shadow-overlay">
			<div class="flex max-h-[420px] min-h-0 max-sm:flex-col">
				<ul class="flex w-40 shrink-0 flex-col border-r border-line py-1 max-sm:w-full max-sm:flex-row max-sm:overflow-x-auto max-sm:border-r-0 max-sm:border-b" aria-label="Filter fields">
					<li><button class="menu-item w-full whitespace-nowrap {current === null ? 'bg-selected text-link' : ''}" aria-pressed={current === null} onclick={() => pick(null)}>All fields</button></li>
					{#each FIELDS as [id, label] (id)}
						<li>
							<button class="menu-item w-full whitespace-nowrap {current === id ? 'bg-selected text-link' : ''}" aria-pressed={current === id} onclick={() => pick(id)}>
								<span class="truncate">{label}</span>
								{#if active(id)}<span class="ml-auto size-1.5 shrink-0 rounded-full bg-accent" aria-label="(set)"></span>{/if}
							</button>
						</li>
					{/each}
				</ul>
				<div class="min-w-0 flex-1 overflow-auto py-1">
					{#if current}
						<div class="px-2 pb-1">
							<input bind:this={searchEl} class="input h-7 text-sm" placeholder={`Search ${FIELDS.find(([x]) => x === current)![1].toLowerCase()}`} aria-label={`Search ${FIELDS.find(([x]) => x === current)![1]} values`} bind:value={needle} />
						</div>
						{@render values(current, false)}
					{:else}
						{#each FIELDS as [id] (id)}{@render values(id, true)}{/each}
					{/if}
				</div>
			</div>
			<div class="flex items-center gap-2 border-t border-line px-2 py-1.5">
				<button class="btn btn-subtle btn-sm" onclick={() => set({ ...f, assignees: [], labels: [], milestones: [], authors: [], statuses: [] })}><X size={14} /> Clear all</button>
				<span class="ml-auto pr-1 text-xs text-muted">Numbers count the loaded cards</span>
			</div>
		</div>
	{/if}
</div>
