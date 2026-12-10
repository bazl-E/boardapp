<!-- A work item key that never wraps. `compact` shortens long multi-repo keys for tight spots (backlog rows, cards):
     SMK-boardapp-sandbox-2-1 shows as SMK-boar…x-2-1, with the full key in the tooltip and for screen readers. -->
<script lang="ts">
	import { compactKey } from '@boardapp/shared/keys';

	let { itemKey, compact = false, done = false, class: klass = '' }: { itemKey: string; compact?: boolean; done?: boolean; class?: string } = $props();
	const shown = $derived(compact ? compactKey(itemKey) : itemKey);
</script>

<span class="font-mono text-xs whitespace-nowrap text-muted {done ? 'line-through' : ''} {klass}" title={shown !== itemKey ? itemKey : undefined} data-key={itemKey}
	>{#if shown !== itemKey}<span aria-hidden="true">{shown}</span><span class="sr-only">{itemKey}</span>{:else}{itemKey}{/if}</span
>
