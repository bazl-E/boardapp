<!-- Work type icon: our own five shapes (hexagon epic, square story, circle task, diamond bug, outline subtask). -->
<script lang="ts">
	let { type, size = 16, label = true }: { type: string | null | undefined; size?: number; label?: boolean } = $props();
	const kind = $derived.by(() => {
		const t = (type ?? '').toLowerCase();
		if (t === 'epic') return 'epic';
		if (t === 'story') return 'story';
		if (t === 'task') return 'task';
		if (t === 'bug') return 'bug';
		if (t === 'subtask' || t === 'sub-task') return 'subtask';
		return type ? 'custom' : 'none';
	});
	const color = $derived(
		kind === 'epic' ? 'text-type-epic' : kind === 'story' ? 'text-type-story' : kind === 'task' ? 'text-type-task' : kind === 'bug' ? 'text-type-bug' : 'text-type-subtask'
	);
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 16 16"
	class="shrink-0 {color}"
	role={label ? 'img' : undefined}
	aria-label={label ? (type ?? 'No type') : undefined}
	aria-hidden={label ? undefined : 'true'}
>
	{#if label}<title>{type ?? 'No type'}</title>{/if}
	{#if kind === 'epic'}
		<path d="M4.5 1.5h7L15 8l-3.5 6.5h-7L1 8z" fill="currentColor" />
		<g stroke="var(--ba-on-type)" stroke-width="1.5" stroke-linecap="round"><path d="M6 5.5h4M5 8h6M6 10.5h4" /></g>
	{:else if kind === 'story'}
		<rect x="1" y="1" width="14" height="14" rx="3" fill="currentColor" />
		<g stroke="var(--ba-on-type)" stroke-width="1.5" stroke-linecap="round"><path d="M4.5 6h7M4.5 10h4.2" /></g>
	{:else if kind === 'task'}
		<circle cx="8" cy="8" r="7" fill="currentColor" />
		<path d="M5 8.2l2 2 4-4.2" fill="none" stroke="var(--ba-on-type)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
	{:else if kind === 'bug'}
		<rect x="3.05" y="3.05" width="9.9" height="9.9" rx="2" transform="rotate(45 8 8)" fill="currentColor" />
		<path d="M8 4.8v3.6" stroke="var(--ba-on-type)" stroke-width="1.6" stroke-linecap="round" />
		<circle cx="8" cy="10.8" r="1" fill="var(--ba-on-type)" />
	{:else if kind === 'subtask'}
		<rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3" fill="none" stroke="currentColor" stroke-width="1.5" />
		<path d="M5.5 4.5v4.5h5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
	{:else if kind === 'custom'}
		<rect x="1" y="1" width="14" height="14" rx="3" fill="currentColor" />
		<text x="8" y="11.2" text-anchor="middle" font-size="9" font-weight="600" fill="var(--ba-on-type)">{(type ?? '?')[0]?.toUpperCase()}</text>
	{:else}
		<rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3" fill="none" stroke="currentColor" stroke-dasharray="2 2" />
	{/if}
</svg>
