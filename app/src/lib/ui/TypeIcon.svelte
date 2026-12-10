<!-- Work type icon: our own shapes (hexagon epic, square story, circle task, diamond bug, outline subtask) plus the
     icons an admin can pick per work type (Fields settings, `typeIcons`). `icon` forces one (the picker previews). -->
<script lang="ts">
	import type { TypeIconId } from '@boardapp/shared';
	import { builtInIcon, iconFor, typeIcons } from './typeIcons.svelte';

	let { type, size = 16, label = true, icon }: { type: string | null | undefined; size?: number; label?: boolean; icon?: TypeIconId } = $props();
	const builtin = $derived(builtInIcon(type));
	const kind = $derived(icon ?? iconFor(typeIcons.map, type) ?? (type ? 'custom' : 'none'));
	// The color stays the type's own; a picked icon on a custom type uses the custom (subtask) color.
	const color = $derived(
		builtin === 'epic' ? 'text-type-epic' : builtin === 'story' ? 'text-type-story' : builtin === 'task' ? 'text-type-task' : builtin === 'bug' ? 'text-type-bug' : 'text-type-subtask'
	);
	const GLYPHS: Partial<Record<TypeIconId, string>> = {
		bolt: 'M9 2.8 4.8 8.8h3l-1 4.4 4.4-6.2h-3z',
		star: 'M8 3.2l1.4 2.9 3.1.4-2.3 2.2.6 3.1L8 10.3l-2.8 1.5.6-3.1-2.3-2.2 3.1-.4z',
		flag: 'M5 12.5V3.5M5 4h5.5l-1.2 2 1.2 2H5',
		shield: 'M8 3l4 1.5v3c0 2.4-1.7 4.2-4 5-2.3-.8-4-2.6-4-5v-3z',
		wrench: 'M10.8 3.4a2.6 2.6 0 0 0-3.1 3.4L3.6 10.9l1.5 1.5 4.1-4.1a2.6 2.6 0 0 0 3.4-3.1l-1.5 1.5-1.4-.4-.4-1.4z',
		book: 'M4 3.5h5.5a1.5 1.5 0 0 1 1.5 1.5v7.5H5.5A1.5 1.5 0 0 1 4 11zM4 11a1.5 1.5 0 0 1 1.5-1.5H11',
		beaker: 'M6 3h4M6.5 3v3.5L3.8 11.5a1 1 0 0 0 .9 1.5h6.6a1 1 0 0 0 .9-1.5L9.5 6.5V3',
		chat: 'M3.5 4.5h9v5.5h-5l-2.5 2v-2H3.5z',
		target: 'M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3zm0 2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
		heart: 'M8 12.5S3.5 9.8 3.5 6.6A2.3 2.3 0 0 1 8 5.5a2.3 2.3 0 0 1 4.5 1.1C12.5 9.8 8 12.5 8 12.5z',
		gem: 'M5 3.5h6l2 2.8L8 12.5 3 6.3zM3 6.3h10M6.5 3.5 6 6.3l2 6.2 2-6.2-.5-2.8'
	};
	// Outline glyphs (lines), the rest are filled.
	const OUTLINE = new Set<TypeIconId>(['flag', 'book', 'beaker', 'gem']);
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 16 16"
	class="shrink-0 {color}"
	data-icon={kind}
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
	{:else if kind in GLYPHS}
		<rect x="1" y="1" width="14" height="14" rx="3" fill="currentColor" />
		{#if OUTLINE.has(kind as TypeIconId)}
			<path d={GLYPHS[kind as TypeIconId]} fill="none" stroke="var(--ba-on-type)" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
		{:else}
			<path d={GLYPHS[kind as TypeIconId]} fill="var(--ba-on-type)" fill-rule="evenodd" />
		{/if}
	{:else if kind === 'custom'}
		<rect x="1" y="1" width="14" height="14" rx="3" fill="currentColor" />
		<text x="8" y="11.2" text-anchor="middle" font-size="9" font-weight="600" fill="var(--ba-on-type)">{(type ?? '?')[0]?.toUpperCase()}</text>
	{:else}
		<rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3" fill="none" stroke="currentColor" stroke-dasharray="2 2" />
	{/if}
</svg>
