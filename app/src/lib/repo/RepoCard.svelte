<!--
	A card on a repository board, laid out like a space board card (lib/board/Card.svelte): summary, labels, then a
	row with the issue's state icon, its number, milestone, comments and assignees. The whole card is a link to the
	issue (it opens the side panel) and the drag handle; cards of people who cannot move them still start a drag, which
	explains what moving needs.
-->
<script lang="ts">
	import { closedBadge, type RepoIssue } from '@boardapp/shared/repoBoard';
	import Avatar from '#lib/ui/Avatar.svelte';
	import ItemKey from '#lib/ui/ItemKey.svelte';
	import LabelChip from '#lib/ui/LabelChip.svelte';
	import { CircleCheck, CircleDot, CircleSlash, MessageSquare, Milestone } from '@lucide/svelte';
	import type { RepoCardField } from './board';

	let {
		issue,
		href,
		selected = false,
		dragging = false,
		hide = [],
		onopen,
		ondragstart,
		ondragend
	}: {
		issue: RepoIssue;
		href: string;
		selected?: boolean;
		dragging?: boolean;
		/** Fields the View menu hides. */
		hide?: RepoCardField[];
		onopen: (e: MouseEvent) => void;
		ondragstart: (e: DragEvent) => void;
		ondragend: () => void;
	} = $props();

	const shown = (f: RepoCardField) => !hide.includes(f);
	const notPlanned = $derived(closedBadge(issue));
	const closed = $derived(issue.state === 'CLOSED');
	const aria = $derived(
		[
			`#${issue.number}`,
			issue.title,
			closed ? (notPlanned ? `closed as ${notPlanned.toLowerCase()}` : 'closed') : 'open',
			issue.assignees.length ? `assigned to ${issue.assignees.map((a) => a.name ?? a.login).join(' and ')}` : 'unassigned'
		].join(', ')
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
	{#if issue.labels.length && shown('labels')}
		<span class="flex items-center gap-1 overflow-hidden" style="max-height:20px" aria-hidden="true">
			{#each issue.labels.slice(0, 2) as l (l.name)}<LabelChip label={l} />{/each}
			{#if issue.labels.length > 2}<span class="text-xs text-muted">+{issue.labels.length - 2}</span>{/if}
		</span>
	{/if}
	<span class="flex items-center gap-1.5 text-xs text-muted" aria-hidden="true">
		{#if !closed}
			<CircleDot size={14} class="shrink-0 text-success" />
		{:else if notPlanned}
			<CircleSlash size={14} class="shrink-0" />
		{:else}
			<CircleCheck size={14} class="shrink-0 text-link" />
		{/if}
		<ItemKey itemKey={`#${issue.number}`} done={closed} />
		{#if notPlanned}<span class="shrink-0 rounded-xs bg-btn-secondary px-1">{notPlanned}</span>{/if}
		{#if issue.milestone && shown('milestone')}
			<span class="flex min-w-0 items-center gap-0.5" title={`Milestone ${issue.milestone}`}><Milestone size={12} class="shrink-0" /><span class="truncate">{issue.milestone}</span></span>
		{/if}
		<span class="flex-1"></span>
		{#if issue.comments && shown('comments')}<span class="flex items-center gap-0.5 tabular-nums"><MessageSquare size={12} />{issue.comments}</span>{/if}
		{#if issue.assignees.length && shown('assignee')}
			<span class="flex -space-x-1">{#each issue.assignees.slice(0, 2) as a (a.login)}<Avatar user={a} size={20} />{/each}</span>
		{/if}
	</span>
</a>
