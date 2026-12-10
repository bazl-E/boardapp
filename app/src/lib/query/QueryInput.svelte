<!-- Query language input: autocomplete for fields, operators, functions and values, plus the error under it. -->
<script lang="ts">
	import { complete, type CompletionContext, type Suggestion } from '@boardapp/shared';
	import { tick } from 'svelte';

	let {
		value = $bindable(''),
		ctx,
		problem = null,
		label = 'Query',
		placeholder = 'status = "In Progress" AND assignee = currentUser()',
		disabled = false,
		multiline = false,
		onsubmit,
		oninput
	}: {
		value?: string;
		ctx: CompletionContext;
		problem?: { pretty: string; error: { message: string } } | null;
		label?: string;
		placeholder?: string;
		disabled?: boolean;
		multiline?: boolean;
		onsubmit?: () => void;
		oninput?: () => void;
	} = $props();

	const id = `q${Math.random().toString(36).slice(2, 8)}`;
	let el = $state<HTMLInputElement | HTMLTextAreaElement | null>(null);
	let open = $state(false);
	let active = $state(0);
	let suggestions = $state<Suggestion[]>([]);

	function refresh() {
		if (!el) return;
		// A suggestion that only repeats what is already typed adds nothing, and a lone one would sit over the Apply button.
		suggestions = complete(value, el.selectionStart ?? value.length, ctx, 12).filter((s) => value.slice(s.from, s.to) !== s.insert);
		active = 0;
		open = suggestions.length > 0 && document.activeElement === el;
	}

	async function accept(s: Suggestion) {
		const after = value.slice(s.to);
		const sep = after.startsWith(' ') || s.kind === 'function' ? '' : ' ';
		value = value.slice(0, s.from) + s.insert + sep + after;
		oninput?.();
		await tick();
		const pos = s.from + s.insert.length + sep.length;
		el?.setSelectionRange(pos, pos);
		el?.focus();
		refresh();
	}

	function keydown(e: KeyboardEvent) {
		if (open && suggestions.length) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				active = (active + 1) % suggestions.length;
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				active = (active - 1 + suggestions.length) % suggestions.length;
				return;
			}
			if (e.key === 'Tab' || (e.key === 'Enter' && !e.metaKey && !e.ctrlKey)) {
				e.preventDefault();
				accept(suggestions[active]!);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				open = false;
				return;
			}
		}
		if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			open = false;
			onsubmit?.();
		}
	}
	const kindLabel: Record<string, string> = { field: 'field', operator: 'op', value: 'value', keyword: 'word', function: 'fn' };
</script>

<div class="relative">
	{#if multiline}
		<textarea
			bind:this={el}
			bind:value
			{id}
			class="input min-h-16 py-2 font-mono text-sm"
			aria-label={label}
			{placeholder}
			{disabled}
			rows="2"
			role="combobox"
			aria-expanded={open}
			aria-controls={`${id}-list`}
			aria-autocomplete="list"
			aria-invalid={!!problem}
			aria-describedby={problem ? `${id}-err` : undefined}
			spellcheck="false"
			oninput={() => { oninput?.(); refresh(); }}
			onclick={refresh}
			onfocus={refresh}
			onblur={() => setTimeout(() => (open = false), 120)}
			onkeydown={keydown}
		></textarea>
	{:else}
		<input
			bind:this={el}
			bind:value
			{id}
			class="input font-mono text-sm"
			aria-label={label}
			{placeholder}
			{disabled}
			role="combobox"
			aria-expanded={open}
			aria-controls={`${id}-list`}
			aria-autocomplete="list"
			aria-invalid={!!problem}
			aria-describedby={problem ? `${id}-err` : undefined}
			spellcheck="false"
			autocomplete="off"
			oninput={() => { oninput?.(); refresh(); }}
			onclick={refresh}
			onfocus={refresh}
			onblur={() => setTimeout(() => (open = false), 120)}
			onkeydown={keydown}
		/>
	{/if}
	{#if open}
		<ul id={`${id}-list`} role="listbox" class="motion-pop z-dropdown absolute top-full left-0 mt-1 max-h-64 w-full min-w-56 overflow-auto rounded-md border border-line bg-raised py-1 shadow-overlay">
			{#each suggestions as s, i (s.kind + s.label + i)}
				<li role="option" aria-selected={i === active}>
					<button
						type="button"
						tabindex="-1"
						class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm {i === active ? 'bg-selected' : 'hover:bg-hover'}"
						onmousedown={(e) => { e.preventDefault(); accept(s); }}
					>
						<span class="w-10 shrink-0 text-xs text-muted">{kindLabel[s.kind] ?? s.kind}</span>
						<span class="min-w-0 flex-1 truncate font-mono">{s.label}</span>
						{#if s.detail}<span class="truncate text-xs text-muted">{s.detail}</span>{/if}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if problem}
		<pre id={`${id}-err`} role="alert" class="mt-1 overflow-x-auto rounded-sm bg-danger-subtle px-2 py-1 font-mono text-xs whitespace-pre text-danger-text">{problem.pretty}</pre>
	{/if}
</div>
