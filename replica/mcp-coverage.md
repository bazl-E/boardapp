# MCP coverage of the API contract

Date: 2026-12-10. Every route of the shared API contract (`shared/src/api.ts` plus the contract files it merges) and the
MCP tool that does the same thing (`worker/src/mcp/tools.ts`), so an assistant can do what a person can do in the app.
The tool list with descriptions is in [mcp.md](mcp.md).

**135 routes: 116 behind at least one of the 127 tools, 19 without a tool on purpose** (reasons in the table and in
`NOT_TOOLS` in `tools.ts`). `worker/test/mcp/coverage.test.ts` fails when a route has neither a tool nor a reason, so a
new route cannot be forgotten. Some routes back several tools (`GET /spaces/:sid/items` feeds the report tools, the
automation rules route the create, update and delete rule tools).

How a tool keeps to the person's limits:

- **Scope:** read < write < admin, checked against the grant row and the token on every call. Tools that only read are
  `read`; changes to items, comments, sprints, versions, components and the person's own things (stars, saved filters,
  dashboards, preferences, templates) are `write`; space settings, workflow, fields, automation, notification rules,
  organization work types, creating, adopting and removing spaces, deleting and transferring items are `admin`.
- **Space allow-list** (connections limited to chosen spaces): every tool that acts in a space takes `sid` and is refused
  for other spaces, and every item it names must be in that space: the path item, sub-task, link and duplicate targets,
  a linked create's parent, bulk ops and their move target space (`toSid`), merged items, item stars. Comments must be on
  the named item; attachment files in a space repository. Saved filters and their email subscriptions must be in an
  allowed space (a filter for every space can be saved but not emailed). Lists are cut to the allowed spaces (spaces,
  notifications, saved filters, stars, filter subscriptions, muted spaces; built-in templates only). Tools that reach
  beyond one space (`list_repos`, `create_space`, `adopt_space`, `set_notification_prefs`, `delete_space_template`) are
  refused.
- **Confirm:** the 22 destructive tools only describe what would happen unless called with `confirm: true`.
- **Untrusted text, secrets, audit:** as in mcp.md: people's text comes back as `untrusted_text`, results are scrubbed of
  tokens, every call is audited with ids and field names only.

## Routes and tools
### Auth and account

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /auth/login` | none | Browser sign-in redirect to GitHub; an MCP connection has its own OAuth flow. |
| `GET /auth/callback` | none | GitHub sign-in callback (also ends the MCP connection flow); not an action. |
| `POST /auth/logout` | none | Ends the browser session; MCP connections are revoked on the Connected apps page instead. |
| `GET /me` | `get_me` (read) |  |
| `DELETE /me` | none | Deletes the account and every connection; only the person, in the browser, after typing a confirmation. |

### Spaces and settings

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /spaces` | `list_spaces` (read) |  |
| `GET /repos` | `list_repos` (read) | refused for space-limited connections |
| `POST /spaces` | `create_space` (admin) | refused for space-limited connections |
| `POST /spaces/adopt` | `adopt_space` (admin) | refused for space-limited connections |
| `GET /spaces/:sid` | `get_space` (read) |  |
| `PATCH /spaces/:sid/config` | `update_space_config` (admin) |  |
| `DELETE /spaces/:sid` | `delete_space` (admin, confirm) |  |
| `GET /spaces/:sid/automation` | `get_automation` (read) |  |
| `PUT /spaces/:sid/automation/actor` | `enable_automation` (admin) |  |
| `DELETE /spaces/:sid/automation/actor` | `disable_automation` (admin, confirm) |  |
| `POST /spaces/:sid/fields` | `create_custom_field` (admin) |  |
| `PATCH /spaces/:sid/fields/:fid` | `edit_custom_field` (admin) |  |
| `DELETE /spaces/:sid/fields/:fid` | `delete_custom_field` (admin, confirm) |  |
| `PUT /spaces/:sid/repos` | `set_space_repos` (admin) |  |
| `PUT /spaces/:sid/statuses` | `set_statuses` (admin) |  |
| `PUT /spaces/:sid/priorities` | `set_priorities` (admin) |  |
| `GET /spaces/:sid/labels` | `list_labels` (read) |  |
| `PUT /spaces/:sid/labels` | `set_labels` (admin) |  |
| `GET /spaces/:sid/work-types` | `list_work_types` (read) |  |
| `GET /spaces/:sid/components` | `list_components` (read) |  |
| `POST /spaces/:sid/components` | `create_component` (write) |  |
| `PATCH /spaces/:sid/components` | `edit_component` (write) |  |
| `DELETE /spaces/:sid/components` | `delete_component` (admin, confirm) |  |
| `GET /spaces/:sid/versions` | `list_versions` (read) |  |
| `POST /spaces/:sid/versions` | `create_version` (write) |  |
| `PATCH /spaces/:sid/versions` | `edit_version` (write) |  |
| `DELETE /spaces/:sid/versions` | `delete_version` (admin, confirm) |  |
| `GET /spaces/:sid/members` | `list_members` (read) |  |

### Items, comments and item view

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /spaces/:sid/items` | `list_items` (read), `report_summary` (read), `report_velocity` (read), `report_cycle_time` (read), `report_time_in_status` (read), `report_workload` (read), `report_cumulative_flow` (read), `report_burndown` (read) |  |
| `GET /spaces/:sid/changes` | none | Cheap poll that keeps an open browser tab fresh; tools read current data on every call. |
| `POST /spaces/:sid/items` | `create_item` (write) |  |
| `GET /spaces/:sid/items/by-number/:n` | `get_item_by_number` (read) |  |
| `GET /items/:iid` | `get_item` (read), `get_item_history` (read) |  |
| `PATCH /items/:iid` | `update_item` (write) |  |
| `PATCH /items/:iid/fields` | `set_item_fields` (write) |  |
| `POST /items/:iid/rank` | `rank_item` (write) |  |
| `POST /items/:iid/children` | `add_child` (write) |  |
| `DELETE /items/:iid/children/:cid` | `remove_child` (write, confirm) |  |
| `POST /items/:iid/blocked-by` | `add_blocked_by` (write) |  |
| `DELETE /items/:iid/blocked-by` | `remove_blocked_by` (write, confirm) |  |
| `POST /items/:iid/relates` | `add_relates` (write) |  |
| `POST /items/:iid/close` | `close_item` (write) |  |
| `POST /items/:iid/transfer` | `transfer_item` (admin, confirm) |  |
| `DELETE /items/:iid` | `delete_item` (admin, confirm) |  |
| `GET /items/:iid/comments` | `list_comments` (read) |  |
| `POST /items/:iid/comments` | `add_comment` (write) |  |
| `PATCH /comments/:cid` | `edit_comment` (write) |  |
| `DELETE /comments/:cid` | `delete_comment` (write, confirm) |  |
| `POST /comments/:cid/reactions` | `react_comment` (write) |  |
| `DELETE /comments/:cid/reactions` | `unreact_comment` (write) |  |
| `POST /items/:iid/attachments` | `upload_attachment` (write) |  |
| `GET /items/:iid/attachments` | `list_attachments` (read) |  |
| `PUT /items/:iid/cover` | `set_card_cover` (write) |  |
| `GET /items/:iid/development` | `get_development` (read) |  |
| `GET /spaces/:sid/custom-fields` | `list_custom_fields` (read) |  |
| `PUT /items/:iid/start-date` | `set_start_date` (write) |  |
| `PUT /items/:iid/custom/:fid` | `set_custom_field` (write) |  |
| `POST /items/:iid/archive` | `archive_item` (write, confirm) |  |
| `DELETE /items/:iid/archive` | `restore_item` (write) |  |
| `GET /spaces/:sid/archived` | `list_archived_items` (read) |  |
| `GET /items/:iid/social` | `get_item_social` (read) |  |
| `PUT /items/:iid/vote` | `vote_item` (write) |  |
| `PUT /items/:iid/presence` | none | Browser heartbeat showing who has an item open; an assistant has no open view. |
| `DELETE /items/:iid/vote` | `unvote_item` (write) |  |
| `PUT /items/:iid/watchers` | `add_watcher` (write) |  |
| `DELETE /items/:iid/watchers` | `remove_watcher` (write, confirm) |  |
| `GET /items/:iid/deployments` | `get_deployments` (read) |  |
| `POST /items/:iid/branch` | `create_branch` (write) |  |
| `DELETE /items/:iid/attachments/:id` | `delete_attachment` (write, confirm) |  |
| `GET /attachments/:owner/:repo/:n/:file` | `get_attachment` (read) |  |
| `PUT /items/:iid/watch` | `watch_item` (write) |  |
| `DELETE /items/:iid/watch` | `unwatch_item` (write) |  |
| `POST /batch` | `batch_update` (write) |  |
| `POST /markdown` | none | Renders a markdown preview to HTML for the editor; tools take and return markdown text. |

### Sprints

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `POST /spaces/:sid/sprints` | `create_sprint` (write) |  |
| `PATCH /spaces/:sid/sprints/:spid` | `edit_sprint` (write) |  |
| `DELETE /spaces/:sid/sprints/:spid` | `delete_sprint` (admin, confirm) |  |
| `POST /spaces/:sid/sprints/:spid/start` | `start_sprint` (write) |  |
| `POST /spaces/:sid/sprints/:spid/complete` | `complete_sprint` (write, confirm) |  |

### Search, filters, notifications, live

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /search` | `search_items` (read) |  |
| `GET /filters` | `list_saved_filters` (read) |  |
| `POST /filters` | `create_saved_filter` (write) |  |
| `PATCH /filters` | `update_saved_filter` (write) |  |
| `DELETE /filters` | `delete_saved_filter` (write, confirm) |  |
| `GET /notifications` | `list_notifications` (read) |  |
| `POST /notifications/read` | `mark_notifications_read` (write) |  |
| `GET /me/notification-prefs` | `get_notification_prefs` (read) |  |
| `PUT /me/notification-prefs` | `set_notification_prefs` (write) | refused for space-limited connections |
| `POST /push/subscriptions` | none | Registers a browser for push notifications; tied to a device. |
| `GET /push/vapid-key` | none | Browser push setup (public key for the service worker). |
| `DELETE /push/subscriptions` | none | Removes a browser push registration; tied to a device. |
| `GET /spaces/:sid/live` | none | WebSocket upgrade for live hints between browser tabs. |
| `POST /webhooks/github` | none | Called by GitHub with a signed payload, never by a person. |

### Reports

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /spaces/:sid/reports/history` | `report_history` (read) |  |

### Dashboards

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /spaces/:sid/dashboards` | `dashboard_list` (read), `dashboard_get` (read) |  |
| `PUT /spaces/:sid/dashboards/:did` | `save_dashboard` (write) |  |
| `DELETE /spaces/:sid/dashboards/:did` | `delete_dashboard` (write, confirm) |  |

### Email

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /me/email` | none | Holds the person's email address; email settings stay in the browser so an assistant never reads or changes where mail goes. |
| `PUT /me/email` | none | Changes the email address and sends a confirmation mail; kept out of reach of assistants (mail to an address the assistant picked). |
| `POST /me/email/confirm-again` | none | Sends a confirmation mail; part of the browser email setup. |
| `POST /email/confirm` | none | Confirms an address with the token from the mail (public route, the token is a secret). |
| `POST /email/unsubscribe` | none | One-click unsubscribe from a mail link (public route, signed token). |
| `GET /dev/mail` | none | Development mailbox, local only. |
| `DELETE /dev/mail` | none | Development mailbox, local only. |
| `GET /me/filter-subscriptions` | `list_filter_subscriptions` (read) |  |
| `POST /me/filter-subscriptions` | `subscribe_filter` (write) |  |
| `DELETE /me/filter-subscriptions/:id` | `unsubscribe_filter` (write, confirm) |  |

### Notification rules

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /spaces/:sid/notification-rules` | `get_notification_rules` (read) |  |
| `PUT /spaces/:sid/notification-rules` | `set_notification_rules` (admin) |  |

### Space templates

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /me/space-templates` | `list_space_templates` (read) |  |
| `POST /me/space-templates` | `save_space_template` (write) |  |
| `DELETE /me/space-templates/:id` | `delete_space_template` (write, confirm) | refused for space-limited connections |

### Organization work types

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /spaces/:sid/org-work-types` | `list_org_work_types` (read) |  |
| `POST /spaces/:sid/org-work-types` | `create_org_work_type` (admin) |  |
| `PATCH /spaces/:sid/org-work-types/:tid` | `edit_org_work_type` (admin) |  |

### Automation rules

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /spaces/:sid/automation-rules` | `list_automation_rules` (admin) |  |
| `PUT /spaces/:sid/automation-rules` | `create_automation_rule` (admin), `update_automation_rule` (admin), `delete_automation_rule` (admin, confirm) |  |
| `POST /spaces/:sid/automation-rules/dry-run` | `dry_run_automation_rule` (admin) |  |

### Navigation and stars

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /me/stars` | `list_stars` (read) |  |
| `PUT /me/stars` | `star` (write) |  |
| `DELETE /me/stars` | `unstar` (write) |  |
| `GET /spaces/:sid/attachments` | `list_space_attachments` (read) |  |

### Bulk merge

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `POST /spaces/:sid/merge` | `merge_items` (write, confirm) |  |

### Work log and time tracking

| Route | Tool (scope) | Notes |
| --- | --- | --- |
| `GET /items/:iid/worklog` | `get_work_log` (read) |  |
| `POST /items/:iid/worklog` | `log_work` (write) |  |
| `PATCH /items/:iid/worklog/:cid` | `edit_work_log` (write) |  |
| `DELETE /items/:iid/worklog/:cid` | `delete_work_log` (write, confirm) |  |
| `PUT /items/:iid/estimate` | `set_estimate` (write) |  |
| `POST /items/:iid/worklog/recount` | `recount_work_log` (admin) |  |
| `GET /spaces/:sid/worklog` | `time_report` (read) |  |

### Outside the contract

| Route | Tool | Why |
| --- | --- | --- |
| `GET /api/mcp/grants`, `POST /api/mcp/grants/:id/revoke` | none | Connection management (Connected apps page). An assistant must not list, widen or revoke connections, its own or others. |
| `/oauth/*`, `/.well-known/*`, `POST /mcp` | none | The MCP connection itself (OAuth 2.1 and the endpoint). |
