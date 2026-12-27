<script lang="ts">
	import type { Snippet } from 'svelte';
	import { createQuery } from '@tanstack/svelte-query';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { forgetInput } from '#lib/ui/motion.js';
	import { trackNavigation } from '#lib/liveUrl.js';
	import { page } from '$app/state';
	import { api, ApiRequestError, MOCK, mockSetSignedIn } from '#lib/api.js';
	import { qk } from '#lib/queries.js';
	import { isTyping, openCreate, ui } from '#lib/ui.svelte.js';
	import TopBar from './TopBar.svelte';
	import PublicBar from './PublicBar.svelte';
	import Toaster from './Toaster.svelte';
	import CreateDialog from '#lib/item/CreateDialog.svelte';
	import ShortcutsDialog from './ShortcutsDialog.svelte';
	import CommandPalette from './CommandPalette.svelte';
	import Tour from './Tour.svelte';
	import { installChunkReload } from './chunkReload';
	import { isSingleKeyShortcut, shortcuts } from './shortcuts.svelte';
	import { toast } from '#lib/toast.svelte.js';
	import { WifiOff } from '@lucide/svelte';

	let { children }: { children: Snippet } = $props();

	// A new page opens without motion: the click that opened it does not count as input for folds and rows that
	// settle while its data loads (lib/ui/motion.ts).
	beforeNavigate((n) => {
		if (n.from?.url.pathname !== n.to?.url.pathname) forgetInput();
		if (!n.willUnload) trackNavigation(n.to?.url, n.complete);
	});
	afterNavigate((n) => {
		if (n.from?.url.pathname !== n.to?.url.pathname) forgetInput();
	});

	// Mock sign-in arrives as /spaces?mock=1&signin=1
	if (MOCK && typeof location !== 'undefined' && new URLSearchParams(location.search).get('signin') === '1') mockSetSignedIn(true);

	const me = createQuery(() => ({
		queryKey: qk.me,
		queryFn: () => api('GET /me'),
		retry: (n: number, e: unknown) => !(e instanceof ApiRequestError && e.status === 401) && n < 2,
		staleTime: 5 * 60_000
	}));
	const isSignIn = $derived(page.url.pathname === '/');
	const signedOut = $derived(me.error instanceof ApiRequestError && me.error.status === 401);
	// Repository boards (/gh/owner/repo) open signed out too: public repositories, read-only (lib/repo).
	const isPublic = $derived(page.url.pathname.startsWith('/gh/'));
	// Ticket forms and customers' own tickets: for people without an account, so nothing of the app around them.
	const isSupport = $derived(page.url.pathname.startsWith('/support/'));

	$effect(() => {
		ui.me = me.data ?? null;
	});
	$effect(() => {
		// Email confirm and unsubscribe links work signed out (the signed token is the proof).
		if (signedOut && !isSignIn && !isPublic && !isSupport && !page.url.pathname.startsWith('/email/')) goto(`/?next=${encodeURIComponent(page.url.pathname + page.url.search)}`, { replace: true });
	});

	// A lazy chunk of an older build failed to load: reload once (guarded against loops).
	$effect(() => installChunkReload(() => toast('Part of the app failed to load. Reload the page to get the latest version.', 'error')));

	// Ctrl or Cmd+K opens the command palette (also when single-key shortcuts are off).
	let paletteOpen = $state(false);
	// With shortcuts off, single-key presses outside text fields never reach any page handler.
	$effect(() => {
		const block = (e: KeyboardEvent) => {
			if (!shortcuts.enabled && isSingleKeyShortcut(e)) e.stopImmediatePropagation();
		};
		window.addEventListener('keydown', block, { capture: true });
		return () => window.removeEventListener('keydown', block, { capture: true });
	});

	function onKey(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k' && !isSignIn && !isSupport && me.data) {
			e.preventDefault();
			paletteOpen = !paletteOpen;
			return;
		}
		if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e) || isSignIn || isSupport || !me.data) return;
		if (document.querySelector('[role="dialog"]')) return;
		if (e.key === 'c') {
			e.preventDefault();
			openCreate();
		} else if (e.key === '/') {
			e.preventDefault();
			ui.searchFocus++;
		} else if (e.key === '?') {
			ui.shortcutsOpen = true;
		}
	}
</script>

<svelte:window onkeydown={onKey} ononline={() => (ui.online = true)} onoffline={() => (ui.online = false)} />

{#if !ui.online}
	<div role="status" class="z-toast fixed inset-x-0 top-0 flex items-center justify-center gap-2 bg-warning-subtle py-1.5 text-sm text-warning-text">
		<WifiOff size={16} /> You are offline. Changes will fail until the connection is back.
	</div>
{/if}

{#if isSignIn || isSupport}
	{@render children()}
{:else if me.isPending}
	<div class="flex min-h-screen items-center justify-center text-muted" aria-busy="true">Loading…</div>
{:else if signedOut && isPublic}
	<div class="flex h-dvh flex-col">
		<PublicBar />
		<div class="flex min-h-0 flex-1">{@render children()}</div>
	</div>
{:else if me.isError && !signedOut}
	<div class="flex min-h-screen flex-col items-center justify-center gap-3">
		<p class="text-md">We could not reach the server.</p>
		<p class="text-muted">{(me.error as Error).message}</p>
		<button class="btn btn-primary" onclick={() => me.refetch()}>Try again</button>
	</div>
{:else if me.data}
	<div class="flex h-dvh flex-col">
		<TopBar />
		<div class="flex min-h-0 flex-1">{@render children()}</div>
	</div>
	<CreateDialog />
	<ShortcutsDialog />
	<CommandPalette bind:open={paletteOpen} />
	<Tour />
{/if}

<Toaster />
