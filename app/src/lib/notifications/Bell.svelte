<!-- Bell in the top bar: unread count and the inbox dropdown. -->
<script lang="ts">
	import { createQuery, useQueryClient } from '@tanstack/svelte-query';
	import { goto } from '$app/navigation';
	import type { Notification } from '@boardapp/shared';
	import { api } from '#lib/api.js';
	import { timeAgo } from '#lib/board.js';
	import { NOTIFY_EVENT } from '#lib/mock/notifications.js';
	import { toastError } from '#lib/toast.svelte.js';
	import Menu from '#lib/ui/Menu.svelte';
	import { notificationLink, notificationsKey } from './link';
	import { INBOX_TABS, emptyInboxText, filterInbox, loadInboxView, saveInboxView, unreadByTab, type InboxTab } from './inbox';
	import { ArrowRightLeft, AtSign, Bell, CalendarCheck, Rocket, Flag, MessageSquare, PlusSquare, Settings, UserMinus, UserPlus, Layers, Tag, PencilLine } from '@lucide/svelte';

	const qc = useQueryClient();
	let open = $state(false);
	const inbox = createQuery(() => ({
		queryKey: notificationsKey,
		queryFn: () => api('GET /notifications'),
		refetchInterval: 60_000,
		refetchOnWindowFocus: true
	}));
	const unread = $derived(inbox.data?.unread ?? 0);
	const saved = typeof localStorage !== 'undefined' ? loadInboxView() : { tab: 'all' as InboxTab, onlyUnread: false };
	let tab = $state<InboxTab>(saved.tab);
	let onlyUnread = $state(saved.onlyUnread);
	const shown = $derived(filterInbox(inbox.data?.items ?? [], tab, onlyUnread));
	const tabUnread = $derived(unreadByTab(inbox.data?.items ?? []));
	function setView(t: InboxTab, u: boolean) {
		tab = t;
		onlyUnread = u;
		saveInboxView({ tab: t, onlyUnread: u });
	}

	$effect(() => {
		if (open) qc.invalidateQueries({ queryKey: notificationsKey });
	});
	$effect(() => {
		const again = () => qc.invalidateQueries({ queryKey: notificationsKey });
		window.addEventListener(NOTIFY_EVENT, again);
		return () => window.removeEventListener(NOTIFY_EVENT, again);
	});

	const ICONS = {
		assigned: UserPlus,
		unassigned: UserMinus,
		status_changed: ArrowRightLeft,
		priority_changed: Flag,
		sprint_changed: Layers,
		commented: MessageSquare,
		mentioned: AtSign,
		created: PlusSquare,
		sprint_started: Rocket,
		sprint_completed: CalendarCheck,
		labeled: Tag,
		renamed: PencilLine
	} as const;

	function markLocal(ids: string[] | 'all') {
		qc.setQueryData(notificationsKey, (d: { items: Notification[]; unread: number; cursor: string | null } | undefined) => {
			if (!d) return d;
			const now = new Date().toISOString();
			let marked = 0;
			const items = d.items.map((n) => {
				if (n.readAt || (ids !== 'all' && !ids.includes(n.id))) return n;
				marked++;
				return { ...n, readAt: now };
			});
			return { ...d, items, unread: ids === 'all' ? 0 : Math.max(0, d.unread - marked) };
		});
	}

	async function openOne(n: Notification, close: () => void) {
		close();
		if (!n.readAt) {
			// Opening the menu starts a refetch; cancel it so its older reply cannot undo the local read.
			await qc.cancelQueries({ queryKey: notificationsKey });
			markLocal([n.id]);
			api('POST /notifications/read', { body: { ids: [n.id] } })
				.catch((e) => toastError(e, 'Could not mark it as read'))
				.finally(() => qc.invalidateQueries({ queryKey: notificationsKey }));
		}
		const href = notificationLink(n);
		if (href) goto(href);
	}

	async function readAll() {
		await qc.cancelQueries({ queryKey: notificationsKey });
		markLocal('all');
		try {
			await api('POST /notifications/read', { body: { all: true } });
		} catch (e) {
			toastError(e, 'Could not mark everything as read');
		}
		qc.invalidateQueries({ queryKey: notificationsKey });
	}
</script>

<Menu label={unread ? `Notifications, ${unread} unread` : 'Notifications'} align="right" width="w-96 max-w-[calc(100vw-1rem)]" triggerClass="icon-btn relative" bind:open>
	{#snippet trigger()}
		<Bell size={20} />
		{#if unread}
			<span class="absolute -top-0.5 -right-0.5 min-w-4 rounded-pill bg-danger px-1 text-center text-[10px] leading-4 font-semibold text-on-danger" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>
		{/if}
	{/snippet}
	{#snippet children(close)}
		<div class="flex items-center justify-between border-b border-line px-3 pt-1 pb-2">
			<span class="font-semibold">Notifications</span>
			<div class="flex items-center gap-1">
				<button class="btn btn-subtle px-2 text-sm" onclick={readAll} disabled={!unread}>Mark all as read</button>
				<a class="icon-btn" href="/settings/notifications" aria-label="Notification settings" onclick={close}><Settings size={16} /></a>
			</div>
		</div>
		<div class="flex items-center gap-1 border-b border-line px-2 py-1.5">
			<div class="flex items-center gap-1" role="group" aria-label="Show">
				{#each INBOX_TABS as t (t.id)}
					<button
						type="button"
						class="btn btn-subtle h-7 px-2 text-sm {tab === t.id ? 'bg-accent-subtle text-accent-text' : ''}"
						aria-pressed={tab === t.id}
						onclick={() => setView(t.id, onlyUnread)}
					>
						{t.label}{#if tabUnread[t.id]}<span class="ml-1 text-xs text-muted">{tabUnread[t.id]}</span>{/if}
					</button>
				{/each}
			</div>
			<!-- A button switch (named by its text, not a label), so the rows' "Unread" dots stay the only labelled "Unread" things. -->
			<button
				type="button"
				role="switch"
				aria-checked={onlyUnread}
				class="ml-auto flex items-center gap-1.5 rounded-sm px-1 text-sm {onlyUnread ? 'text-fg' : 'text-muted'} hover:bg-hover"
				onclick={() => setView(tab, !onlyUnread)}
			>
				<span class="relative inline-block h-4 w-7 rounded-pill transition-colors {onlyUnread ? 'bg-accent' : 'bg-sunken'}" aria-hidden="true">
					<span class="absolute top-0.5 size-3 rounded-pill bg-raised shadow-raised left-0.5 transition-transform motion-fast {onlyUnread ? 'translate-x-3' : ''}"></span>
				</span>
				Only unread
			</button>
		</div>
		{#if inbox.isPending}
			<div class="px-3 py-6 text-center text-sm text-muted">Loading…</div>
		{:else if inbox.isError}
			<div class="px-3 py-6 text-center text-sm text-muted">Could not load your notifications.</div>
		{:else}
			{#each shown as n (n.id)}
				{@const Icon = ICONS[n.kind]}
				<button role="menuitem" class="menu-item items-start gap-3 py-2 {n.readAt ? '' : 'bg-accent-subtle/40'}" onclick={() => openOne(n, close)} data-testid="notification">
					<span class="mt-0.5 text-muted"><Icon size={16} /></span>
					<span class="min-w-0 flex-1">
						<span class="block text-sm"><span class="font-semibold">{n.actorLogin}</span> {n.summary}</span>
						<span class="mt-0.5 flex items-center gap-2 text-xs text-muted">
							<span class="font-mono">{n.issueKey}</span>
							<span>{timeAgo(n.createdAt)}</span>
							{#if n.burstCount > 1}<span class="rounded-pill bg-sunken px-1.5" title="{n.burstCount} changes in a row">x{n.burstCount}</span>{/if}
						</span>
					</span>
					{#if !n.readAt}<span class="mt-1.5 size-2 shrink-0 rounded-pill bg-accent" aria-label="Unread"></span>{/if}
				</button>
			{:else}
				<div class="px-3 py-8 text-center text-sm text-muted" data-testid="inbox-empty">{emptyInboxText(tab, onlyUnread)}</div>
			{/each}
		{/if}
	{/snippet}
</Menu>
