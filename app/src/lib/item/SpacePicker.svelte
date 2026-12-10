<!-- Searchable space picker (combobox): Recent spaces (from recently viewed items) above All spaces. -->
<script lang="ts">
	import { matchSpaces } from './createPrefs';

	type S = { id: string; key: string; name: string };
	let { spaces, recent, value = $bindable(''), id = 'space-picker' }: { spaces: S[]; recent: S[]; value?: string; id?: string } = $props();

	let open = $state(false);
	let q = $state('');
	let active = $state(0);
	let input: HTMLInputElement | undefined = $state();
	const current = $derived(spaces.find((s) => s.id === value));
	const shownText = (s: S | undefined) => (s ? `${s.name} (${s.key})` : '');

	const groups = $derived.by(() => {
		const rec = matchSpaces(recent, q);
		const recIds = new Set(rec.map((s) => s.id));
		const all = matchSpaces(spaces, q).filter((s) => !recIds.has(s.id));
		return [
			{ name: 'Recent spaces', list: rec },
			{ name: 'All spaces', list: all }
		].filter((g) => g.list.length);
	});
	const flat = $derived(groups.flatMap((g) => g.list));

	function show() {
		if (open) return;
		open = true;
		q = '';
		active = Math.max(0, flat.findIndex((s) => s.id === value));
	}
	function choose(s: S) {
		value = s.id;
		open = false;
		q = '';
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			if (!open) return show();
			const n = flat.length;
			if (n) active = (active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
		} else if (e.key === 'Enter') {
			if (!open) return;
			e.preventDefault();
			const s = flat[active];
			if (s) choose(s);
		} else if (e.key === 'Escape' && open) {
			e.preventDefault();
			e.stopPropagation();
			open = false;
			q = '';
		}
	}
</script>

<div class="relative">
	<input
		bind:this={input}
		{id}
		class="input"
		role="combobox"
		aria-expanded={open}
		aria-controls="{id}-list"
		aria-autocomplete="list"
		aria-activedescendant={open && flat[active] ? `${id}-opt-${flat[active]!.id}` : undefined}
		autocomplete="off"
		placeholder={open ? shownText(current) || 'Search spaces' : 'Choose a space'}
		value={open ? q : shownText(current)}
		oninput={(e) => {
			q = e.currentTarget.value;
			active = 0;
			open = true;
		}}
		onfocus={show}
		onclick={show}
		onblur={() => {
			open = false;
			q = '';
		}}
		onkeydown={onKey}
	/>
	{#if open}
		<div id="{id}-list" role="listbox" aria-label="Spaces" class="motion-pop z-dropdown absolute top-full right-0 left-0 mt-1 max-h-72 overflow-auto rounded-md border border-line bg-raised py-1 shadow-overlay">
			{#each groups as g (g.name)}
				<div role="group" aria-label={g.name}>
					<div class="px-3 pt-1.5 pb-0.5 text-xs font-semibold text-muted" aria-hidden="true">{g.name}</div>
					{#each g.list as s (s.id)}
						{@const i = flat.indexOf(s)}
						<div
							id="{id}-opt-{s.id}"
							role="option"
							tabindex="-1"
							aria-selected={s.id === value}
							class="menu-item cursor-pointer {i === active ? 'bg-hover' : ''}"
							onmousedown={(e) => e.preventDefault()}
							onclick={() => choose(s)}
							onkeydown={() => {}}
						>
							<span>{s.name}</span><span class="text-sm text-muted">{s.key}</span>
						</div>
					{/each}
				</div>
			{:else}
				<p class="px-3 py-1.5 text-sm text-muted">No spaces match.</p>
			{/each}
		</div>
	{/if}
</div>
