<!-- A list of GitHub logins as removable chips: type a login and press Enter or a comma. -->
<script lang="ts">
	import { X } from '@lucide/svelte';

	let { value = $bindable([]), label, disabled = false }: { value?: string[]; label: string; disabled?: boolean } = $props();
	let draft = $state('');
	let error = $state('');
	const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
	const uid = $props.id();

	function add() {
		const parts = draft.split(/[\s,]+/).map((x) => x.trim().replace(/^@/, '')).filter(Boolean);
		const bad = parts.filter((p) => !LOGIN.test(p));
		error = bad.length ? `Not a GitHub login: ${bad.join(', ')}` : '';
		const next = [...value];
		for (const p of parts.filter((x) => LOGIN.test(x))) if (!next.some((v) => v.toLowerCase() === p.toLowerCase())) next.push(p);
		value = next.slice(0, 25);
		draft = bad.join(' ');
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'Enter' || e.key === ',') {
			e.preventDefault();
			add();
		} else if (e.key === 'Backspace' && !draft && value.length) value = value.slice(0, -1);
	}
</script>

<div class="flex flex-col gap-1 text-sm">
	<label class="font-semibold" for={`${uid}-in`}>{label}</label>
	<div class="input flex h-auto min-h-8 flex-wrap items-center gap-1 py-1">
		{#each value as login (login)}
			<span class="flex items-center gap-1 rounded-xs bg-sunken px-1.5 text-xs">
				@{login}
				{#if !disabled}<button type="button" class="text-muted hover:text-fg" aria-label={`Remove ${login} from ${label}`} onclick={() => (value = value.filter((v) => v !== login))}><X size={12} /></button>{/if}
			</span>
		{/each}
		<input
			id={`${uid}-in`}
			class="min-w-24 flex-1 bg-transparent outline-none"
			placeholder={value.length ? '' : 'GitHub login, then Enter'}
			bind:value={draft}
			onkeydown={onKey}
			onblur={() => draft.trim() && add()}
			{disabled}
			aria-invalid={!!error}
			aria-describedby={error ? `${uid}-err` : undefined}
		/>
	</div>
	{#if error}<span id={`${uid}-err`} class="text-xs text-danger-text">{error}</span>{/if}
</div>
