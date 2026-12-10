<!--
	A card on a repository board. The whole card is a link to the issue (it opens the side panel) and the drag handle;
	cards of people who cannot move them still start a drag, which explains what moving needs.
-->
<script lang="ts">
	import { closedNotPlanned, type RepoIssue } from '@boardapp/shared/repoBoard';
	import Avatar from '#lib/ui/Avatar.svelte';
	import LabelChip from '#lib/ui/LabelChip.svelte';
	import { MessageSquare, Milestone } from '@lucide/svelte';

	let {
		issue,
		href,
		selected = false,
		dragging = false,
		onopen,
		ondragstart,
		ondragend
	}: {
		issue: RepoIssue;
		href: string;
		selected?: boolean;
		dragging?: boolean;
		onopen: (e: MouseEvent) => void;
		ondragstart: (e: DragEvent) => void;
		ondragend: () => void;
	} = $props();

	const notPlanned = $derived(closedNotPlanned(issue));
	const aria = $derived(
		[`#${issue.number} ${issue.title}`, issue.state === 'CLOSED' ? (notPlanned ? 'closed as not planned' : 'closed') : '', issue.assignees.length ? `assigned to ${issue.assignees.map((a) => a.login).join(', ')}` : '']
			.filter(Boolean)
			.join(', ')
	);
</script>

<a
	{href}
	draggable="true"
	aria-label={aria}
	aria-current={selected ? 'true' : undefined}
	title={issue.title}
	data-issue={issue.number}
	class="relative flex min-h-16 flex-col gap-1.5 rounded-sm p-2 shadow-raised motion-fast transition-colors outline-offset-[-2px]
		{selected ? 'border border-accent bg-selected' : 'bg-raised hover:bg-hover'} {dragging ? 'opacity-50' : ''}"
	onclick={onopen}
	{ondragstart}
	{ondragend}
>
	<span class="line-clamp-2 text-sm font-medium {notPlanned ? 'text-muted' : ''}" aria-hidden="true">{issue.title}</span>
	{#if issue.labels.length}
		<span class="flex items-center gap-1 overflow-hidden" style="max-height:20px" aria-hidden="true">
			{#each issue.labels.slice(0, 2) as l (l.name)}<LabelChip label={l} />{/each}
			{#if issue.labels.length > 2}<span class="text-xs text-muted">+{issue.labels.length - 2}</span>{/if}
		</span>
	{/if}
	<span class="flex items-center gap-2 text-xs text-muted" aria-hidden="true">
		<span class="font-mono tabular-nums {issue.state === 'CLOSED' ? 'line-through' : ''}">#{issue.number}</span>
		{#if notPlanned}<span class="rounded-xs bg-btn-secondary px-1">Not planned</span>{/if}
		{#if issue.milestone}<span class="flex min-w-0 items-center gap-0.5"><Milestone size={12} class="shrink-0" /><span class="truncate">{issue.milestone}</span></span>{/if}
		<span class="flex-1"></span>
		{#if issue.comments}<span class="flex items-center gap-0.5"><MessageSquare size={12} />{issue.comments}</span>{/if}
		{#if issue.assignees.length}
			<span class="flex -space-x-1">{#each issue.assignees.slice(0, 2) as a (a.login)}<Avatar user={a} size={20} />{/each}</span>
		{/if}
	</span>
</a>
