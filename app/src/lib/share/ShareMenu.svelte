<!--
	Share menu for a work item: Copy link (/browse/KEY-123), Copy key, Copy as Markdown link, Open on GitHub.
	Usage: <ShareMenu itemKey={item.key} title={item.title} githubUrl={item.url} repoName={item.repoName} number={item.number} />
-->
<script lang="ts">
	import { Link2, Copy, FileText, ExternalLink, Share2, UserPlus } from '@lucide/svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import { toast } from '#lib/toast.svelte.js';
	import { browseUrl, copyText, githubIssueUrl, markdownLink } from './links';

	let {
		itemKey,
		title,
		repoName,
		number,
		githubUrl = undefined,
		origin = undefined,
		align = 'right',
		triggerClass = 'icon-btn',
		oncopied = undefined,
		onshare = undefined
	}: {
		/** When set, the menu offers "Share with a person…" (the item view opens its share dialog). */
		onshare?: () => void;
		itemKey: string;
		title: string;
		repoName: string;
		number: number;
		/** The issue's github.com URL; built from repoName and number when missing. */
		githubUrl?: string;
		/** App origin for links (defaults to location.origin). */
		origin?: string;
		align?: 'left' | 'right';
		triggerClass?: string;
		oncopied?: (what: 'link' | 'key' | 'markdown', text: string) => void;
	} = $props();

	const link = $derived(browseUrl(itemKey, origin));
	const gh = $derived(githubUrl ?? githubIssueUrl(repoName, number));

	async function copy(what: 'link' | 'key' | 'markdown', close: () => void) {
		const text = what === 'link' ? link : what === 'key' ? itemKey : markdownLink(itemKey, title, link);
		close();
		const ok = await copyText(text);
		if (ok) {
			toast(what === 'link' ? 'Link copied' : what === 'key' ? `${itemKey} copied` : 'Markdown link copied', 'success', undefined, 2500);
			oncopied?.(what, text);
		} else toast('Could not copy to the clipboard', 'error');
	}
</script>

<Menu label="Share {itemKey}" {align} {triggerClass} width="w-60">
	{#snippet trigger()}
		<Share2 size={16} aria-hidden="true" />
	{/snippet}
	{#snippet children(close)}
		<button type="button" role="menuitem" class="menu-item" onclick={() => copy('link', close)}>
			<Link2 size={14} aria-hidden="true" /> Copy link
		</button>
		<button type="button" role="menuitem" class="menu-item" onclick={() => copy('key', close)}>
			<Copy size={14} aria-hidden="true" /> Copy key
		</button>
		<button type="button" role="menuitem" class="menu-item" onclick={() => copy('markdown', close)}>
			<FileText size={14} aria-hidden="true" /> Copy as Markdown link
		</button>
		<a role="menuitem" class="menu-item" href={gh} target="_blank" rel="noopener noreferrer" onclick={close}>
			<ExternalLink size={14} aria-hidden="true" /> Open on GitHub
		</a>
		{#if onshare}
			<button type="button" role="menuitem" class="menu-item" onclick={() => (close(), onshare?.())}>
				<UserPlus size={14} aria-hidden="true" /> Share with a person…
			</button>
		{/if}
	{/snippet}
</Menu>
