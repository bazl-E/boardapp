<script lang="ts">
	import type { User } from '@boardapp/shared';
	import { initials } from '#lib/board.js';
	import { User as UserIcon } from '@lucide/svelte';

	let { user, size = 24, ring = false }: { user: User | null | undefined; size?: number; ring?: boolean } = $props();
	let broken = $state(false);
	const label = $derived(user ? (user.name ?? user.login) : 'Unassigned');
</script>

{#if !user}
	<span
		class="inline-flex shrink-0 items-center justify-center rounded-pill border border-dashed border-line-strong text-muted"
		class:ring-2={ring}
		class:ring-accent={ring}
		style="width:{size}px;height:{size}px"
		title="Unassigned"
		role="img"
		aria-label="Unassigned"
	>
		<UserIcon size={Math.round(size * 0.6)} />
	</span>
{:else if user.avatarUrl && !broken}
	<img
		src={user.avatarUrl}
		alt={label}
		title={label}
		class="shrink-0 rounded-pill"
		class:ring-2={ring}
		class:ring-accent={ring}
		style="width:{size}px;height:{size}px"
		onerror={() => (broken = true)}
	/>
{:else}
	<span
		class="inline-flex shrink-0 select-none items-center justify-center rounded-pill bg-avatar-bg font-semibold text-avatar-text"
		class:ring-2={ring}
		class:ring-accent={ring}
		style="width:{size}px;height:{size}px;font-size:{Math.max(8, Math.round(size * 0.4))}px"
		title={label}
		role="img"
		aria-label={label}>{initials(user.name ?? user.login)}</span
	>
{/if}
