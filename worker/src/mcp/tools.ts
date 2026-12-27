import type { RouteKey } from '@boardapp/shared/api';
import type { McpScope } from '@boardapp/shared/mcp/types';

/**
 * The MCP tool catalogue. Every tool is a thin wrapper around one route of the shared API contract,
 * so the route's own zod validation, permission checks and business rules run unchanged (nothing is
 * duplicated here). A few tools (attachments, reports, dashboards, rules, history, stars) have a custom runner in server.ts.
 *
 * - `scope`: the grant scope the tool needs (read < write < admin).
 * - `space`: 'required' when the tool acts inside a space (checked against the grant's allow-list).
 * - `destructive`: needs an approval for the exact call (approvals.ts); without it the tool only says what would happen.
 */
export interface ToolDef {
	name: string;
	route: RouteKey;
	scope: McpScope;
	title: string;
	description: string;
	space: 'required' | 'none';
	/** Accepts a `query` object (pagination cursors, filters). */
	query?: boolean;
	/** Accepts a `body` object (validated by the route's own schema). */
	body?: boolean;
	destructive?: boolean;
	/** Destructive only for some bodies (deleting options or labels, moving items to another space): then it needs an approval too. */
	destructiveWhen?: (body: Record<string, unknown>) => boolean;
	/** Custom runner name in server.ts instead of the plain route call. */
	custom?: 'upload' | 'download' | 'summary' | 'report' | 'dashboards' | 'rules' | 'history' | 'stars';
	/**
	 * Reaches beyond one space (every repository, a new space, account-wide settings): refused for connections
	 * limited to chosen spaces.
	 */
	allSpaces?: boolean;
	/** Extra id arguments a custom runner takes besides the route's path parameters. */
	args?: ('did' | 'ruleId')[];
	/** For `custom: 'report'`: which aggregate of shared/src/reports/aggregate.ts to return. */
	report?: ReportKind;
}

export type ReportKind = 'velocity' | 'cycle_time' | 'time_in_status' | 'workload' | 'cumulative_flow' | 'burndown';

/** Shared wording for the report tools' query object (the Reports screen's filters, as text). */
const REPORT_QUERY =
	'query (all optional): range = this-sprint, last-sprint, 7d, 30d (default), 90d or custom (with from and to, YYYY-MM-DD); ' +
	'filters sprint, type, assignee, status, priority, label as comma-separated ids or names (assignee: logins, @me, @none), ' +
	'and not-<filter> to leave those out (for example not-status=Done). Reads at most 500 items and the history of the first 400.';
const R = (report: ReportKind) => ({ custom: 'report' as const, report, query: true });

const t = (name: string, route: RouteKey, scope: McpScope, title: string, description: string, o: Partial<ToolDef> = {}): ToolDef => ({
	name,
	route,
	scope,
	title,
	description,
	space: route.includes(':sid') || route.includes(':iid') || route.includes('/comments/') ? 'required' : 'none',
	...o
});

const W = { body: true } as const;

/** Shared wording for the optional transition input of status moves (workflow transition rules). */
const TRANSITION =
	' When the space has workflow transition rules, a status move may need more: pass body.transition = { resolution, comment, assignee } ' +
	'(resolution = completed or not_planned, only for a move to a done status). A move a rule needs fields for fails with workflow_fields and details.missing; ' +
	'a move a rule keeps from this person fails with workflow_forbidden.';
const D = { body: true, destructive: true } as const;

export const TOOLS: ToolDef[] = [
	// ---- spaces and boards (read)
	t('list_spaces', 'GET /spaces', 'read', 'List spaces', 'Spaces (boards) the user can open.'),
	t('get_space', 'GET /spaces/:sid', 'read', 'Get a space', 'A space with its board columns (statuses), sprints, priorities and settings.'),
	t('list_items', 'GET /spaces/:sid/items', 'read', 'List board and backlog items', 'Items of a space (board and backlog), paged: pass query.cursor from the previous page.', { query: true }),
	t('get_item_by_number', 'GET /spaces/:sid/items/by-number/:n', 'read', 'Get an item by number', 'Find an item by its issue number in the space.'),
	t('list_archived_items', 'GET /spaces/:sid/archived', 'read', 'List archived items', 'Archived items of a space.'),
	t('list_members', 'GET /spaces/:sid/members', 'read', 'List space members', 'People who can be assigned. query.q filters by login.', { query: true }),
	t('list_labels', 'GET /spaces/:sid/labels', 'read', 'List labels', 'Labels of the space.'),
	t('list_work_types', 'GET /spaces/:sid/work-types', 'read', 'List work types', 'Work types (story, bug, task...) of the space.'),
	t('list_components', 'GET /spaces/:sid/components', 'read', 'List components', 'Components of the space.'),
	t('list_versions', 'GET /spaces/:sid/versions', 'read', 'List versions', 'Fix versions (milestones) of the space.'),
	t('list_custom_fields', 'GET /spaces/:sid/custom-fields', 'read', 'List custom fields', 'Custom fields of the space.'),
	t('get_automation', 'GET /spaces/:sid/automation', 'read', 'Get automation state', 'Automation consent and recent log of the space.'),
	t('search_items', 'GET /search', 'read', 'Search items', 'Search with the query language. query.q is the query, query.spaces a comma-separated list of space ids.', { query: true }),
	// ---- items (read)
	t('get_item', 'GET /items/:iid', 'read', 'Get an item', 'An item with its fields, description, links, sub-tasks and history (get_item_history returns the history alone).'),
	t('list_comments', 'GET /items/:iid/comments', 'read', 'List comments', 'Comments of an item, paged with query.cursor.', { query: true }),
	t('get_item_social', 'GET /items/:iid/social', 'read', 'Get votes and watchers', 'Votes and watchers of an item.', { query: true }),
	t('list_attachments', 'GET /items/:iid/attachments', 'read', 'List attachments', 'Attachments of an item.'),
	t('get_attachment', 'GET /attachments/:owner/:repo/:n/:file', 'read', 'Get an attachment', 'Download one attachment as base64 (5 MB at most). Use owner, repo, n and file from list_attachments.', {
		custom: 'download',
		space: 'required'
	}),
	t('get_development', 'GET /items/:iid/development', 'read', 'Get linked pull requests and branches', 'Pull requests, branches and commits linked to an item.'),
	// ---- reports, notifications, filters (read)
	t('report_summary', 'GET /spaces/:sid/items', 'read', 'Report summary', 'The Summary tab as numbers: done, updated and created in the last 7 days and open items due in the next 7, counts by status category, status, priority, work type and assignee, open versus done, and story points, over the first 500 items.', { custom: 'summary' }),
	t('report_history', 'GET /spaces/:sid/reports/history', 'read', 'Report history', 'Status, close, reopen and assignment events of the space (the Summary tab activity feed), paged with query.cursor.', { query: true }),
	t('report_velocity', 'GET /spaces/:sid/items', 'read', 'Velocity per sprint', `Committed and completed items and story points per started sprint, with average cycle time (by the items' current Sprint value). ${REPORT_QUERY}`, R('velocity')),
	t('report_cycle_time', 'GET /spaces/:sid/items', 'read', 'Cycle time', `Days from first in-progress to done, for items completed in the date range: average, median, 85th percentile, per sprint, and the slowest items. ${REPORT_QUERY}`, R('cycle_time')),
	t('report_time_in_status', 'GET /spaces/:sid/items', 'read', 'Average time in each status', `Average days items spent in each status (time in the current status counts up to now). ${REPORT_QUERY}`, R('time_in_status')),
	t('report_workload', 'GET /spaces/:sid/items', 'read', 'Workload by assignee', `Items and story points per assignee, split by status (an item with two assignees counts for both; unassigned last). ${REPORT_QUERY}`, R('workload')),
	t('report_cumulative_flow', 'GET /spaces/:sid/items', 'read', 'Cumulative flow', `Items in each status at the end of every day of the date range (at most 120 days). ${REPORT_QUERY}`, R('cumulative_flow')),
	t('report_burndown', 'GET /spaces/:sid/items', 'read', 'Sprint burndown', "Work left at the end of each working day of a sprint, the ideal line, and scope added after the start (by the items' current Sprint value; the space's working days). query (all optional): sprint = id or name (default: the active sprint, else the latest started one), unit = points (default) or count, and the report filters type, assignee, status, priority, label (and not-<filter>). Reads at most 500 items and the history of the first 400.", R('burndown')),
	t('dashboard_list', 'GET /spaces/:sid/dashboards', 'read', 'List dashboards', 'Dashboards of the space: the shared ones (space settings) and your private ones, with id, name, shared and the widget kinds.', { custom: 'dashboards' }),
	t('dashboard_get', 'GET /spaces/:sid/dashboards', 'read', 'Get a dashboard', 'One dashboard (shared or your private one) with its widgets, their filters, ranges and queries. did: the id from dashboard_list. Run a widget with the report tools or search_items.', {
		custom: 'dashboards',
		args: ['did']
	}),
	t('list_notifications', 'GET /notifications', 'read', 'List notifications', 'Your notifications, paged with query.cursor.', { query: true }),
	t('get_notification_rules', 'GET /spaces/:sid/notification-rules', 'read', 'Get notification rules', 'The space\'s notification rules: for each event the extra recipients (assignee, reporter, watchers, space admins, named people), and githubChanges: whether changes made directly on github.com notify too (on by default).'),
	t('get_notification_prefs', 'GET /me/notification-prefs', 'read', 'Get your notification settings', 'Your notification settings: events, muted spaces, only my items, push, and githubChanges (changes made directly on github.com).'),
	t('list_saved_filters', 'GET /filters', 'read', 'List saved filters', 'Your saved filters and the ones shared with you (access: owner, edit or view), with name, description and query. Run one with search_items using its query.'),
	t('list_stars', 'GET /me/stars', 'read', 'List starred spaces and items', 'Spaces and items you starred, newest first (kind, targetId, spaceId, key, title).'),
	t('get_work_log', 'GET /items/:iid/worklog', 'read', 'Get the work log', 'Work log entries of an item (who, minutes, date started, note) and its time totals in minutes: estimate, time spent, remaining (stored and counted from the entries).', { query: true }),
	t('time_report', 'GET /spaces/:sid/worklog', 'read', 'Time report', 'Work logged in the space: one row per entry (person, item key, sprint id, minutes, date started), read from the items with time logged. partial = true when not every item could be read.'),
	t('get_me', 'GET /me', 'read', 'Who am I', 'The signed-in person: login, name, avatar, and the GitHub organizations they belong to (and whether an organization blocks the app). Use the login for @me.'),
	t('get_item_history', 'GET /items/:iid', 'read', 'Get item history', "The item's History tab: status changes (timeline) and other events (assignees, labels, title, version, close and reopen, parent, and field changes the app made: priority, story points, sprint, due and start dates, estimate, custom fields), oldest first.", { custom: 'history' }),
	t('get_deployments', 'GET /items/:iid/deployments', 'read', 'Get deployments', "GitHub deployments of the linked pull requests' latest commits (environment, state, time, URL, pull request number), newest first."),
	t('list_repos', 'GET /repos', 'read', 'List your repositories', 'GitHub repositories you can link to a space (for create_space and set_space_repos). query.q filters by name, query.owner by owner. Refused for connections limited to chosen spaces.', { query: true, allSpaces: true }),
	t('list_org_work_types', 'GET /spaces/:sid/org-work-types', 'read', 'List organization work types', "The native GitHub issue types of the organization that owns the space, whether you can manage them, and why not when you cannot."),
	t('list_space_templates', 'GET /me/space-templates', 'read', 'List space templates', 'Built-in space templates and the ones you saved (statuses, priorities, workflow, board, fields), for create_space. Connections limited to chosen spaces see the built-in ones only.'),
	t('list_filter_subscriptions', 'GET /me/filter-subscriptions', 'read', 'List filter subscriptions', 'Saved filters whose results are emailed to you (daily or weekly, hour, day, time zone, last sent).'),
	t('list_space_attachments', 'GET /spaces/:sid/attachments', 'read', 'List attachments in a space', 'Every attachment of the items in the space (name, size, kind, repo and issue number). partial = true when GitHub cut the list short.'),

	// ---- items (write)
	t('create_item', 'POST /spaces/:sid/items', 'write', 'Create an item', 'Create an item in the space. body: the create-item fields (title, type, status, assignees...).', W),
	t('update_item', 'PATCH /items/:iid', 'write', 'Update an item', 'Change title, description, status, assignees, labels, priority, sprint, points, due date, components, fix version, flag. body: the fields to change.', W),
	t('set_item_fields', 'PATCH /items/:iid/fields', 'write', 'Set board fields', `Set project fields (status, priority, sprint, points, due date) of an item.${TRANSITION}`, W),
	t('set_start_date', 'PUT /items/:iid/start-date', 'write', 'Set start date', 'body.date: YYYY-MM-DD or null.', W),
	t('set_custom_field', 'PUT /items/:iid/custom/:fid', 'write', 'Set a custom field', 'Set a custom field value of an item. Fields with a kind take text: paragraph, checkbox (true or false), url (https://...), people (comma separated logins), labels (comma separated), cascade ("Parent > Child"), timestamp (YYYY-MM-DDTHH:MM); a formula is computed and cannot be set.', W),
	t('rank_item', 'POST /items/:iid/rank', 'write', 'Rank an item', `Move an item before or after another one, optionally into another status (body.statusOptionId).${TRANSITION}`, W),
	t('add_child', 'POST /items/:iid/children', 'write', 'Add a sub-task', 'Make body.childId a sub-task (child) of the item.', W),
	t('add_blocked_by', 'POST /items/:iid/blocked-by', 'write', 'Add a blocking link', 'Mark the item as blocked by body.issueId.', W),
	t('add_relates', 'POST /items/:iid/relates', 'write', 'Add a relates link', 'Link the item to body.issueId as related.', W),
	t('close_item', 'POST /items/:iid/close', 'write', 'Close or reopen an item', 'Close with a resolution, or reopen. body: the close fields.', W),
	t('restore_item', 'DELETE /items/:iid/archive', 'write', 'Restore an archived item', 'Bring an archived item back.'),
	t('vote_item', 'PUT /items/:iid/vote', 'write', 'Vote', 'Add your vote to an item.'),
	t('unvote_item', 'DELETE /items/:iid/vote', 'write', 'Remove vote', 'Remove your vote from an item.'),
	t('set_card_cover', 'PUT /items/:iid/cover', 'write', 'Set a card cover', 'Pick the board card cover of an item: body { sid, cover } with cover { kind: "color", color } (blue, green, purple, red, amber, teal, dawn, ocean, dusk, meadow), { kind: "image", id } (an image attachment file name), { kind: "none" }, or null for the first image again. A space keeps at most 300 picked covers.', W),
	t('watch_item', 'PUT /items/:iid/watch', 'write', 'Watch an item', 'Get notifications for an item.', W),
	t('unwatch_item', 'DELETE /items/:iid/watch', 'write', 'Stop watching', 'Stop notifications for an item.'),
	t('add_watcher', 'PUT /items/:iid/watchers', 'write', 'Add a watcher', 'body.login: who should watch.', W),
	t('create_branch', 'POST /items/:iid/branch', 'write', 'Create a branch', 'Create a development branch for an item.', W),
	t('batch_update', 'POST /batch', 'write', 'Bulk change items', 'Apply one change to several items (the bulk change of the app). Set notify to false to skip boardapp\'s in-app, push and email notices; GitHub\'s own notifications still go out.', { body: true, space: 'required', destructiveWhen: (b) => Array.isArray(b.ops) && b.ops.some((o) => (o as { op?: unknown } | null)?.op === 'transfer') }),
	t('log_work', 'POST /items/:iid/worklog', 'write', 'Log work', 'Log time on an item. body: minutes (whole minutes, 2h 30m = 150), started (YYYY-MM-DD), note (optional), remaining (optional minutes: set the remaining time; left out, it goes down by the time logged). The entry is a comment on the issue; the Time spent and Remaining fields are recounted. Needs write access to the space; the time fields are made on first use.', W),
	t('set_estimate', 'PUT /items/:iid/estimate', 'write', 'Set the original estimate', 'body.minutes: the original estimate in minutes, or null to clear it. Remaining is recounted from it.', W),
	t('upload_attachment', 'POST /items/:iid/attachments', 'write', 'Upload an attachment', 'Attach a file: name, contentType and base64 content (10 MB at most; executables and scripts are refused).', { custom: 'upload' }),
	t('edit_work_log', 'PATCH /items/:iid/worklog/:cid', 'write', 'Edit a work log entry', 'Change a work log entry (cid: the entry id from get_work_log). body: minutes, started (YYYY-MM-DD), note, remaining (optional). Your own entries only (space admins can change any). Time spent and Remaining are recounted.', W),
	t('star', 'PUT /me/stars', 'write', 'Star a space or item', 'Add a star (the Starred list in the sidebar). body: kind = space (targetId = sid) or item (targetId = the item id), and optional key and title to show. 200 stars at most.', { body: true, custom: 'stars', space: 'required' }),
	t('unstar', 'DELETE /me/stars', 'write', 'Remove a star', 'Remove a star. body: kind (space or item) and targetId.', { body: true, custom: 'stars', space: 'required' }),
	t('save_dashboard', 'PUT /spaces/:sid/dashboards/:did', 'write', 'Save a private dashboard', 'Create or replace one of your private dashboards in the space. body: the dashboard { id (= did), name, widgets: [{ id, kind, w, range?, filters?, query?, sprint?, title? }] }. 20 private dashboards per space at most. Shared dashboards are space settings (update_space_config, config.dashboards).', W),
	t('create_saved_filter', 'POST /filters', 'write', 'Save a filter', 'Save a search as a filter. body: name, query (the query language), spaceId (or null for every space), description, starred, viewers and editors (logins to share with).', W),
	t('update_saved_filter', 'PATCH /filters', 'write', 'Change a saved filter', 'body.id plus the fields to change (name, query, description; the owner also spaceId, starred, viewers, editors). Editors may change name, description and query.', W),
	t('subscribe_filter', 'POST /me/filter-subscriptions', 'write', 'Email a filter', "Email a saved filter's results to you. body: filterId (your own filter), frequency (daily or weekly), hour (0 to 23), weekday (0 Sunday to 6 Saturday, weekly only), timeZone (for example Asia/Kolkata). Needs a confirmed email address in the app.", W),
	t('set_notification_prefs', 'PUT /me/notification-prefs', 'write', 'Change your notification settings', 'Replace your notification settings. body: { pushEnabled, events (notification kinds), mutedSpaces (space ids), onlyMyItems, githubChanges? } (read them first with get_notification_prefs and send them back changed). githubChanges false stops notifications about changes made directly on github.com; left out, it stays as it is. Refused for connections limited to chosen spaces (it is account-wide).', { body: true, allSpaces: true }),
	t('save_space_template', 'POST /me/space-templates', 'write', 'Save a space as a template', "Save the space's setup (statuses, priorities, workflow, board, fields) as one of your templates. body: name, description (optional). 20 templates at most.", { body: true, space: 'required' }),
	// ---- comments (write)
	t('add_comment', 'POST /items/:iid/comments', 'write', 'Add a comment', 'body.body: the comment text (markdown).', W),
	t('edit_comment', 'PATCH /comments/:cid', 'write', 'Edit a comment', 'body.body: the new text.', W),
	t('react_comment', 'POST /comments/:cid/reactions', 'write', 'React to a comment', 'Add an emoji reaction.', W),
	t('unreact_comment', 'DELETE /comments/:cid/reactions', 'write', 'Remove a reaction', 'Remove your emoji reaction.', W),
	// ---- sprints, versions, components (write)
	t('create_sprint', 'POST /spaces/:sid/sprints', 'write', 'Create a sprint', 'Create a sprint.', W),
	t('edit_sprint', 'PATCH /spaces/:sid/sprints/:spid', 'write', 'Edit a sprint', 'Rename or change the dates, start and end times, goal or automatic start and complete (needs the space\'s automation account) of a sprint.', W),
	t('start_sprint', 'POST /spaces/:sid/sprints/:spid/start', 'write', 'Start a sprint', 'Start a sprint.', W),
	t('create_version', 'POST /spaces/:sid/versions', 'write', 'Create a version', 'Create a fix version.', W),
	t('edit_version', 'PATCH /spaces/:sid/versions', 'write', 'Edit a version', 'Edit or release a fix version.', W),
	t('create_component', 'POST /spaces/:sid/components', 'write', 'Create a component', 'Create a component.', W),
	t('edit_component', 'PATCH /spaces/:sid/components', 'write', 'Edit a component', 'Edit a component.', W),
	t('mark_notifications_read', 'POST /notifications/read', 'write', 'Mark notifications read', 'body.ids or body.all: true.', W),

	// ---- destructive (write scope, approval required)
	t('complete_sprint', 'POST /spaces/:sid/sprints/:spid/complete', 'write', 'Complete a sprint', 'Complete a sprint; open items go to body.destination (backlog, new, or a sprint id).', D),
	t('archive_item', 'POST /items/:iid/archive', 'write', 'Archive an item', 'Archive an item (it can be restored).', D),
	t('merge_items', 'POST /spaces/:sid/merge', 'write', 'Merge items', 'Merge body.mergeIds (1 to 10) into body.keepId: the kept item gets their descriptions (each under a heading with its key), labels and assignees, their sub-items and links (blocks, is blocked by, relates, clones, causes) move to it, it gets one comment listing what was merged, and the others are closed as duplicates of it. First call with body.dryRun: true (changes nothing, needs no approval) to get the plan and show it to the person. Then call with body.step = 0; the approval you get covers every step of this merge: send it with step 0 and with every `next` the response gives until next is null (one step per call).', D),
	t('remove_child', 'DELETE /items/:iid/children/:cid', 'write', 'Remove a sub-task link', 'Detach a sub-task from its parent.', { destructive: true }),
	t('remove_blocked_by', 'DELETE /items/:iid/blocked-by', 'write', 'Remove a blocking link', 'Remove a blocked-by link.', D),
	t('remove_watcher', 'DELETE /items/:iid/watchers', 'write', 'Remove a watcher', 'body.login: who stops watching.', D),
	t('delete_comment', 'DELETE /comments/:cid', 'write', 'Delete a comment', 'Delete a comment.', { destructive: true }),
	t('delete_work_log', 'DELETE /items/:iid/worklog/:cid', 'write', 'Delete a work log entry', 'Delete a work log entry (cid from get_work_log); Time spent and Remaining are recounted. Your own entries only (space admins can delete any).', { destructive: true }),
	t('delete_dashboard', 'DELETE /spaces/:sid/dashboards/:did', 'write', 'Delete a private dashboard', 'Delete one of your private dashboards in the space.', { destructive: true }),
	t('delete_saved_filter', 'DELETE /filters', 'write', 'Delete a saved filter', 'Delete a saved filter you own (body.id), with its email subscriptions.', D),
	t('unsubscribe_filter', 'DELETE /me/filter-subscriptions/:id', 'write', 'Stop emailing a filter', 'Remove a filter subscription (id from list_filter_subscriptions).', { destructive: true }),
	t('delete_space_template', 'DELETE /me/space-templates/:id', 'write', 'Delete a space template', 'Delete one of your saved space templates (built-in ones cannot be deleted). Refused for connections limited to chosen spaces.', { destructive: true, allSpaces: true }),
	t('delete_attachment', 'DELETE /items/:iid/attachments/:id', 'write', 'Delete an attachment', 'Delete an attachment.', { destructive: true }),

	// ---- admin
	t('update_space_config', 'PATCH /spaces/:sid/config', 'admin', 'Change space settings', 'Change space and board settings (columns, workflow, card layout...). body: { rev, patch }. Dropping an entry of a list (a board, a dashboard, a column...) needs approval.', W),
	t('set_statuses', 'PUT /spaces/:sid/statuses', 'admin', 'Set workflow statuses', 'Replace the status list (board columns); items on a removed status move to body.moves[id].', { ...W, destructive: true }),
	t('set_priorities', 'PUT /spaces/:sid/priorities', 'admin', 'Set priorities', 'Replace the priority list. body.deletes names the priorities to remove (items lose that value); removing needs approval.', { ...W, destructiveWhen: (b) => Array.isArray(b.deletes) && b.deletes.length > 0 }),
	t('set_labels', 'PUT /spaces/:sid/labels', 'admin', 'Set labels', 'Create, rename, recolor or delete labels in every repository of the space (body.ops). A delete removes the label from every issue and needs approval.', { ...W, destructiveWhen: (b) => Array.isArray(b.ops) && b.ops.some((o) => (o as { op?: unknown } | null)?.op === 'delete') }),
	t('set_space_repos', 'PUT /spaces/:sid/repos', 'admin', 'Set space repositories', 'Repositories linked to the space (body.repoIds: the whole list). Dropping one needs approval.', W),
	t('create_custom_field', 'POST /spaces/:sid/fields', 'admin', 'Create a custom field', 'Create a custom field: dataType TEXT, NUMBER, DATE or SINGLE_SELECT (with options), or a kind of our own (paragraph, checkbox, url, people, labels with optional choices, formula with formula like "{Story points} * 2", cascade with tree { parent: [children] }, timestamp).', W),
	t('edit_custom_field', 'PATCH /spaces/:sid/fields/:fid', 'admin', 'Edit a custom field', 'Rename a custom field or change its options, formula, dependent dropdown tree or label choices.', { ...W, destructiveWhen: (b) => Array.isArray(b.deletes) && b.deletes.length > 0 }),
	t('list_automation_rules', 'GET /spaces/:sid/automation-rules', 'admin', 'List automation rules', 'Automation rules of the space (when an event happens, if a query matches, then act), with who changed them last.'),
	t('create_automation_rule', 'PUT /spaces/:sid/automation-rules', 'admin', 'Create an automation rule', 'Add a rule. body: { id? (made up when left out), name, enabled, trigger: { event: created, status_changed (toStatus?), assigned, field_changed (field), commented, pr_opened or pr_merged }, condition (query, \'\' for every item), actions (1 to 5: set_field, assign, add_label, comment, transition), triggersOthers? }. Try it first with dry_run_automation_rule. A space has 20 rules at most.', { body: true, custom: 'rules' }),
	t('update_automation_rule', 'PUT /spaces/:sid/automation-rules', 'admin', 'Change an automation rule', 'Change the rule ruleId: body holds the fields to change (name, enabled, trigger, condition, actions, triggersOthers); the rest stays.', {
		body: true,
		custom: 'rules',
		args: ['ruleId']
	}),
	t('delete_automation_rule', 'PUT /spaces/:sid/automation-rules', 'admin', 'Delete an automation rule', 'Delete the rule ruleId.', { custom: 'rules', args: ['ruleId'], destructive: true }),
	t('dry_run_automation_rule', 'POST /spaces/:sid/automation-rules/dry-run', 'admin', 'Dry-run an automation rule', 'Which items (first 200 of the board) body.rule would change right now and how, plus problems with the rule. Changes nothing.', W),
	t('enable_automation', 'PUT /spaces/:sid/automation/actor', 'admin', 'Run automation as me', 'Turn on webhook automation, acting as you.'),
	t('disable_automation', 'DELETE /spaces/:sid/automation/actor', 'admin', 'Turn automation off', 'Turn off webhook automation.', { destructive: true }),
	t('create_space', 'POST /spaces', 'admin', 'Create a space', 'Create a space: a GitHub Project with the board fields, linked to repositories. body: name, key (2 to 10 capitals and digits, starting with a letter), owner (login or organization), repoIds (1 to 10, from list_repos), template (scrum or kanban), templateId (optional, from list_space_templates). The answer lists the steps; when one failed, call again with body.spaceId to resume. Refused for connections limited to chosen spaces.', { body: true, allSpaces: true }),
	t('adopt_space', 'POST /spaces/adopt', 'admin', 'Adopt a Project as a space', 'Use an existing GitHub Project that already has a board app configuration as a space. body: projectId (node id), key. Refused for connections limited to chosen spaces.', { body: true, allSpaces: true }),
	t('set_notification_rules', 'PUT /spaces/:sid/notification-rules', 'admin', 'Set notification rules', 'Space admins only. body: { rules, githubChanges? }. rules replaces every event\'s extra recipients (read them first with get_notification_rules): { <event>: { assignee, reporter, watchers, admins (true or false each), users (up to 20 logins) } }, events created, assigned, status_changed, commented, mentioned, sprint_started, sprint_completed. githubChanges turns notifications about changes made directly on github.com on or off for the space (left out, it stays as it is).', W),
	t('create_org_work_type', 'POST /spaces/:sid/org-work-types', 'admin', 'Create an organization work type', "Add a native GitHub issue type to the organization that owns the space. body: name, color (GRAY, BLUE, GREEN, YELLOW, ORANGE, RED, PINK, PURPLE), description. Organization admins only; 25 types at most.", W),
	t('edit_org_work_type', 'PATCH /spaces/:sid/org-work-types/:tid', 'admin', 'Edit an organization work type', 'Rename, recolor, describe, enable or disable a native issue type (tid from list_org_work_types). Organization admins only.', W),
	t('recount_work_log', 'POST /items/:iid/worklog/recount', 'admin', 'Recount time totals', 'Write the Time spent and Remaining fields counted from the work log entries (when they drifted). Space admins only.', W),
	t('delete_space', 'DELETE /spaces/:sid', 'admin', 'Remove a space from the app', 'Remove the space from the board app: its configuration block, webhooks and the app\'s own records (watches, notifications, repository links). The GitHub Project and its issues stay. Space admins only.', { destructive: true }),
	t('transfer_item', 'POST /items/:iid/transfer', 'admin', 'Transfer an item', 'Move an item to another repository (body.repoId).', D),
	t('delete_item', 'DELETE /items/:iid', 'admin', 'Delete an item', 'Delete an item for good.', { destructive: true }),
	t('delete_sprint', 'DELETE /spaces/:sid/sprints/:spid', 'admin', 'Delete a sprint', 'Delete a sprint.', { destructive: true }),
	t('delete_version', 'DELETE /spaces/:sid/versions', 'admin', 'Delete a version', 'Delete a fix version (body.title).', D),
	t('delete_component', 'DELETE /spaces/:sid/components', 'admin', 'Delete a component', 'Delete a component (body.name).', D),
	t('delete_custom_field', 'DELETE /spaces/:sid/fields/:fid', 'admin', 'Delete a custom field', 'Delete a custom field and its values.', { destructive: true })
];

/**
 * Routes of the API contract that have no tool on purpose, with the reason
 * (worker/test/mcp/coverage.test.ts checks that every route is either here or behind a tool).
 */
export const NOT_TOOLS: Partial<Record<RouteKey, string>> = {
	'GET /auth/options': 'Which sign-in buttons the sign-in page shows.',
	'GET /auth/login': 'Browser sign-in redirect to GitHub; an MCP connection has its own OAuth flow.',
	'GET /auth/callback': 'GitHub sign-in callback (also ends the MCP connection flow); not an action.',
	'POST /auth/logout': 'Ends the browser session; MCP connections are revoked on the Connected apps page instead.',
	'DELETE /me': 'Deletes the account and every connection; only the person, in the browser, after typing a confirmation.',
	'GET /spaces/:sid/changes': 'Cheap poll that keeps an open browser tab fresh; tools read current data on every call.',
	'PUT /items/:iid/presence': 'Browser heartbeat showing who has an item open; an assistant has no open view.',
	'POST /markdown': 'Renders a markdown preview to HTML for the editor; tools take and return markdown text.',
	'GET /push/vapid-key': 'Browser push setup (public key for the service worker).',
	'POST /push/subscriptions': 'Registers a browser for push notifications; tied to a device.',
	'DELETE /push/subscriptions': 'Removes a browser push registration; tied to a device.',
	'GET /spaces/:sid/live': 'WebSocket upgrade for live hints between browser tabs.',
	'POST /webhooks/github': 'Called by GitHub with a signed payload, never by a person.',
	'GET /me/email': "Holds the person's email address; email settings stay in the browser so an assistant never reads or changes where mail goes.",
	'PUT /me/email': 'Changes the email address and sends a confirmation mail; kept out of reach of assistants (mail to an address the assistant picked).',
	'POST /me/email/confirm-again': 'Sends a confirmation mail; part of the browser email setup.',
	'POST /email/confirm': 'Confirms an address with the token from the mail (public route, the token is a secret).',
	'POST /email/unsubscribe': 'One-click unsubscribe from a mail link (public route, signed token).',
	'GET /dev/mail': 'Development mailbox, local only.',
	'DELETE /dev/mail': 'Development mailbox, local only.',
	// Repository boards (/gh/owner/repo): a browser view of any repository's issues, outside spaces.
	'GET /gh/:owner/:repo': "Browser view of any repository's issues outside a space; assistants work in spaces, and plain issues are GitHub's own tools' job.",
	'GET /gh/:owner/:repo/issues': "Pages of any repository's issues for the repository board view; inside a space, search_items and list_items read issues.",
	'GET /gh/:owner/:repo/issues/:n': 'Reads one issue for the repository board view; inside a space, get_item reads issues.',
	'POST /gh/:owner/:repo/issues': 'Opens an issue from the repository board view; inside a space, create_item does this.',
	'PATCH /gh/:owner/:repo/issues/:n': 'Card moves on the repository board view (close, reopen, assign); inside a space, the item tools do this.',
	'POST /gh/:owner/:repo/issues/:n/comments': 'Comments from the repository board view; inside a space, add_comment does this.',
	// Customer tickets (off unless TICKETS=on): text from strangers next to personal data, a poor thing to hand to an assistant.
	'GET /spaces/:sid/ticket-form': "The ticket form's settings; browser only, like the tickets.",
	'PUT /spaces/:sid/ticket-form': "Opens a public form; a person decides that in the browser.",
	'GET /spaces/:sid/tickets': "Lists customers' tickets: personal data and untrusted text, browser only.",
	'GET /spaces/:sid/tickets/:tid': "Reads a customer's messages: personal data and untrusted text, browser only.",
	'PATCH /spaces/:sid/tickets/:tid': "Links or closes a ticket; browser only, like reading it.",
	'POST /spaces/:sid/tickets/:tid/messages': "Writes to a customer; only a person does that.",
	'DELETE /spaces/:sid/tickets/:tid': "Deletes a ticket for good; only a person, in the browser.",
	'GET /support/forms/:fid': "The public form for customers without an account.",
	'POST /support/forms/:fid/tickets': "A customer sends the public form.",
	'POST /support/ticket': "A customer reads their ticket with the secret from their link.",
	'POST /support/ticket/messages': "A customer writes in their ticket with the secret from their link."
};

/** Path parameters of a route key, in order (`:sid`, `:iid`...). */
export function pathParams(route: RouteKey): string[] {
	return [...route.matchAll(/:(\w+)/g)].map((m) => m[1]!);
}

export const TOOL_BY_NAME = new Map(TOOLS.map((d) => [d.name, d]));
