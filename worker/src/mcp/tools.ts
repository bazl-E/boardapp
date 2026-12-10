import { routes, type RouteKey } from '@boardapp/shared/api';
import type { McpScope } from '@boardapp/shared/mcp/types';

/**
 * The MCP tool catalogue. Every tool is a thin wrapper around one route of the shared API contract,
 * so the route's own zod validation, permission checks and business rules run unchanged (nothing is
 * duplicated here). A few tools (attachments, report summary) have a custom runner in server.ts.
 *
 * - `scope`: the grant scope the tool needs (read < write < admin).
 * - `space`: 'required' when the tool acts inside a space (checked against the grant's allow-list).
 * - `destructive`: needs `confirm: true`; without it the tool only says what would happen.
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
	/** Custom runner name in server.ts instead of the plain route call. */
	custom?: 'upload' | 'download' | 'summary' | 'report' | 'dashboards' | 'rules';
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
	t('get_item', 'GET /items/:iid', 'read', 'Get an item', 'An item with its fields, links, sub-tasks and history summary.'),
	t('list_comments', 'GET /items/:iid/comments', 'read', 'List comments', 'Comments of an item, paged with query.cursor.', { query: true }),
	t('get_item_social', 'GET /items/:iid/social', 'read', 'Get votes and watchers', 'Votes and watchers of an item.', { query: true }),
	t('list_attachments', 'GET /items/:iid/attachments', 'read', 'List attachments', 'Attachments of an item.'),
	t('get_attachment', 'GET /attachments/:owner/:repo/:n/:file', 'read', 'Get an attachment', 'Download one attachment as base64 (5 MB at most). Use owner, repo, n and file from list_attachments.', {
		custom: 'download',
		space: 'required'
	}),
	t('get_development', 'GET /items/:iid/development', 'read', 'Get linked pull requests and branches', 'Pull requests, branches and commits linked to an item.'),
	// ---- reports, notifications, filters (read)
	t('report_summary', 'GET /spaces/:sid/items', 'read', 'Report summary', 'Counts by status, priority and assignee, open versus done, and story points, over the first 500 items.', { custom: 'summary' }),
	...('GET /spaces/:sid/reports/history' in routes
		? [t('report_history', 'GET /spaces/:sid/reports/history' as RouteKey, 'read', 'Report history', 'Status, close, reopen and assignment events, paged with query.cursor.', { query: true })]
		: []),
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
	t('batch_update', 'POST /batch', 'write', 'Bulk change items', 'Apply one change to several items (the bulk change of the app). Set notify to false to skip boardapp\'s in-app, push and email notices; GitHub\'s own notifications still go out.', { body: true, space: 'required' }),
	t('log_work', 'POST /items/:iid/worklog', 'write', 'Log work', 'Log time on an item. body: minutes (whole minutes, 2h 30m = 150), started (YYYY-MM-DD), note (optional), remaining (optional minutes: set the remaining time; left out, it goes down by the time logged). The entry is a comment on the issue; the Time spent and Remaining fields are recounted. Needs write access to the space; the time fields are made on first use.', W),
	t('set_estimate', 'PUT /items/:iid/estimate', 'write', 'Set the original estimate', 'body.minutes: the original estimate in minutes, or null to clear it. Remaining is recounted from it.', W),
	t('upload_attachment', 'POST /items/:iid/attachments', 'write', 'Upload an attachment', 'Attach a file: name, contentType and base64 content (10 MB at most; executables and scripts are refused).', { custom: 'upload' }),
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
	t('set_notification_prefs', 'PUT /me/notification-prefs', 'write', 'Change your notification settings', 'body: { pushEnabled, events, mutedSpaces, onlyMyItems, githubChanges? } (read them first with get_notification_prefs and send them back changed). githubChanges false stops notifications about changes made directly on github.com; left out, it stays as it is.', W),

	// ---- destructive (write scope, confirm required)
	t('complete_sprint', 'POST /spaces/:sid/sprints/:spid/complete', 'write', 'Complete a sprint', 'Complete a sprint; open items go to body.destination (backlog, new, or a sprint id).', D),
	t('archive_item', 'POST /items/:iid/archive', 'write', 'Archive an item', 'Archive an item (it can be restored).', D),
	t('merge_items', 'POST /spaces/:sid/merge', 'write', 'Merge items', 'Merge body.mergeIds (1 to 10) into body.keepId: the kept item gets their descriptions (each under a heading with its key), labels and assignees, their sub-items and links (blocks, is blocked by, relates, clones, causes) move to it, it gets one comment listing what was merged, and the others are closed as duplicates of it. First call with body.dryRun: true (changes nothing, needs no confirm) to get the plan and show it to the person. After they agree, send confirm: true with body.step = 0 and every `next` the response gives until next is null (one step per call).', D),
	t('remove_child', 'DELETE /items/:iid/children/:cid', 'write', 'Remove a sub-task link', 'Detach a sub-task from its parent.', { destructive: true }),
	t('remove_blocked_by', 'DELETE /items/:iid/blocked-by', 'write', 'Remove a blocking link', 'Remove a blocked-by link.', D),
	t('remove_watcher', 'DELETE /items/:iid/watchers', 'write', 'Remove a watcher', 'body.login: who stops watching.', D),
	t('delete_comment', 'DELETE /comments/:cid', 'write', 'Delete a comment', 'Delete a comment.', { destructive: true }),
	t('delete_attachment', 'DELETE /items/:iid/attachments/:id', 'write', 'Delete an attachment', 'Delete an attachment.', { destructive: true }),

	// ---- admin
	t('update_space_config', 'PATCH /spaces/:sid/config', 'admin', 'Change space settings', 'Change space and board settings (columns, workflow, card layout...). body: { rev, patch }.', W),
	t('set_statuses', 'PUT /spaces/:sid/statuses', 'admin', 'Set workflow statuses', 'Replace the status list (board columns).', W),
	t('set_priorities', 'PUT /spaces/:sid/priorities', 'admin', 'Set priorities', 'Replace the priority list.', W),
	t('set_labels', 'PUT /spaces/:sid/labels', 'admin', 'Set labels', 'Create, rename or recolor labels.', W),
	t('set_space_repos', 'PUT /spaces/:sid/repos', 'admin', 'Set space repositories', 'Repositories linked to the space.', W),
	t('create_custom_field', 'POST /spaces/:sid/fields', 'admin', 'Create a custom field', 'Create a custom field: dataType TEXT, NUMBER, DATE or SINGLE_SELECT (with options), or a kind of our own (paragraph, checkbox, url, people, labels with optional choices, formula with formula like "{Story points} * 2", cascade with tree { parent: [children] }, timestamp).', W),
	t('edit_custom_field', 'PATCH /spaces/:sid/fields/:fid', 'admin', 'Edit a custom field', 'Rename a custom field or change its options, formula, dependent dropdown tree or label choices.', W),
	t('set_notification_rules', 'PUT /spaces/:sid/notification-rules', 'admin', 'Change notification rules', 'Space admins only. body: { rules, githubChanges? }: rules replaces every event\'s extra recipients (read them first with get_notification_rules), githubChanges turns notifications about changes made directly on github.com on or off for the space (left out, it stays as it is).', W),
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
	t('transfer_item', 'POST /items/:iid/transfer', 'admin', 'Transfer an item', 'Move an item to another repository (body.repoId).', D),
	t('delete_item', 'DELETE /items/:iid', 'admin', 'Delete an item', 'Delete an item for good.', { destructive: true }),
	t('delete_sprint', 'DELETE /spaces/:sid/sprints/:spid', 'admin', 'Delete a sprint', 'Delete a sprint.', { destructive: true }),
	t('delete_version', 'DELETE /spaces/:sid/versions', 'admin', 'Delete a version', 'Delete a fix version (body.title).', D),
	t('delete_component', 'DELETE /spaces/:sid/components', 'admin', 'Delete a component', 'Delete a component (body.name).', D),
	t('delete_custom_field', 'DELETE /spaces/:sid/fields/:fid', 'admin', 'Delete a custom field', 'Delete a custom field and its values.', { destructive: true })
];

/** Path parameters of a route key, in order (`:sid`, `:iid`...). */
export function pathParams(route: RouteKey): string[] {
	return [...route.matchAll(/:(\w+)/g)].map((m) => m[1]!);
}

export const TOOL_BY_NAME = new Map(TOOLS.map((d) => [d.name, d]));
