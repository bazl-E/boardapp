<!-- Filter menu sections shared by the board, backlog and search: Reporter, Created, Updated, Resolution, Watching, Story points. -->
<script lang="ts">
	import { parsePoints, type ResolutionFilter, type User } from '@boardapp/shared';
	import { toggleIn, type UrlFilter } from '#lib/filterUrl.js';
	import Avatar from '#lib/ui/Avatar.svelte';

	let {
		f,
		patch,
		reporters,
		only
	}: {
		f: UrlFilter;
		patch: (p: Partial<UrlFilter>) => void;
		reporters: Pick<User, 'login' | 'name' | 'avatarUrl'>[];
		/** One section only (the Filter popover's Basic tab, one field selected). */
		only?: string;
	} = $props();
	const on = (id: string) => !only || only === id;

	const PRESETS: [string, string][] = [
		['today', 'Today'],
		['last7', 'Last 7 days'],
		['last30', 'Last 30 days']
	];
	const RES: [ResolutionFilter, string][] = [
		['done', 'Done'],
		['wontDo', "Won't do"],
		['duplicate', 'Duplicate'],
		['unresolved', 'Unresolved']
	];

	const range = (v: string | undefined) => {
		const m = v ? /^([^.]*)\.\.([^.]*)$/.exec(v) : null;
		return m ? { from: m[1]!, to: m[2]! } : null;
	};
	function setRange(k: 'created' | 'updated', from: string, to: string) {
		patch({ [k]: from || to ? `${from}..${to}` : undefined });
	}
	const pts = $derived(f.points ? parsePoints(f.points) : null);
	const ptsRange = $derived(pts && !('none' in pts) ? pts : { min: undefined, max: undefined });
	function setPts(min: string, max: string) {
		const a = min.trim();
		const b = max.trim();
		patch({ points: a || b ? `${a}..${b}` : undefined });
	}
</script>

{#snippet head(text: string)}<div class="px-3 pt-2 text-xs font-semibold text-muted">{text}</div>{/snippet}
{#snippet check(checked: boolean, label: string, onclick: () => void, aria: string)}
	<label class="menu-item cursor-pointer">
		<input type="checkbox" {checked} onchange={onclick} aria-label={aria} />
		<span class="truncate">{label}</span>
	</label>
{/snippet}
{#snippet dates(k: 'created' | 'updated', title: string)}
	{@const v = f[k]}
	{@const r = range(v)}
	{@render head(title)}
	{#each PRESETS as [id, label] (id)}
		{@render check(v === id, label, () => patch({ [k]: v === id ? undefined : id }), `${title}: ${label}`)}
	{/each}
	<div class="flex items-center gap-1 px-3 py-1 text-sm">
		<input class="input h-7 min-w-0 flex-1 px-1 text-xs" type="date" aria-label={`${title} from`} value={r?.from ?? ''} onchange={(e) => setRange(k, e.currentTarget.value, r?.to ?? '')} />
		<span class="text-muted">to</span>
		<input class="input h-7 min-w-0 flex-1 px-1 text-xs" type="date" aria-label={`${title} to`} value={r?.to ?? ''} onchange={(e) => setRange(k, r?.from ?? '', e.currentTarget.value)} />
	</div>
{/snippet}

{#if on('reporter') && reporters.length}
	{@render head('Reporter')}
	{#each reporters as u (u.login)}
		<label class="menu-item cursor-pointer">
			<input type="checkbox" checked={f.reporters?.includes(u.login) ?? false} onchange={() => patch({ reporters: toggleIn(f.reporters, u.login) })} aria-label={`Reported by ${u.name ?? u.login}`} />
			<Avatar user={u} size={18} />
			<span class="truncate">{u.name ?? u.login}</span>
		</label>
	{/each}
{/if}
{#if on('created')}{@render dates('created', 'Created')}{/if}
{#if on('updated')}{@render dates('updated', 'Updated')}{/if}
{#if on('resolution')}
{@render head('Resolution')}
{#each RES as [id, label] (id)}
	{@render check(f.resolutions?.includes(id) ?? false, label, () => patch({ resolutions: toggleIn(f.resolutions, id) as ResolutionFilter[] }), `Resolution: ${label}`)}
{/each}
{/if}
{#if on('watching')}
{@render head('Watching')}
{@render check(!!f.watching, 'Items I watch', () => patch({ watching: f.watching ? undefined : true }), 'Watching: items I watch')}
{/if}
{#if on('points')}
{@render head('Story points')}
{@render check(f.points === 'none', 'No estimate', () => patch({ points: f.points === 'none' ? undefined : 'none' }), 'Points: no estimate')}
<div class="flex items-center gap-1 px-3 py-1 text-sm">
	<input class="input h-7 w-16 px-1 text-xs" type="number" min="0" step="any" placeholder="Min" aria-label="Story points min" value={ptsRange.min ?? ''} onchange={(e) => setPts(e.currentTarget.value, ptsRange.max?.toString() ?? '')} />
	<span class="text-muted">to</span>
	<input class="input h-7 w-16 px-1 text-xs" type="number" min="0" step="any" placeholder="Max" aria-label="Story points max" value={ptsRange.max ?? ''} onchange={(e) => setPts(ptsRange.min?.toString() ?? '', e.currentTarget.value)} />
</div>
{/if}
