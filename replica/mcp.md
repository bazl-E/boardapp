# MCP server: AI assistants in the board app

Date: 2026-12-09 (MCP worker), tools completed 2026-12-10. Code: `worker/src/mcp/`, tests: `worker/test/mcp/`, shared types: `shared/src/mcp/types.ts`,
page: `app/src/routes/settings/connected-apps/`, migration: `worker/migrations/0004_mcp.sql`.

## What it is

A remote [Model Context Protocol](https://modelcontextprotocol.io) server inside the same Cloudflare Worker (free plan, no
extra backend). An AI assistant (Claude Code, Claude Desktop, claude.ai, any MCP client) connects to `/mcp`, the person
approves it once on our consent screen, and the assistant can then do what the person can do in the app, limited to the
permissions and spaces they picked. GitHub stays the authority: every call runs with a GitHub token that belongs to that
one connection, so the assistant can never do more than the person can on GitHub.

- Transport: Streamable HTTP (`POST /mcp`, JSON responses, stateless: a fresh MCP server per request, no Durable Object).
  Protocol versions: whatever `@modelcontextprotocol/sdk` 1.32 supports, newest `2025-11-25`.
- Auth: OAuth 2.1 with `@cloudflare/workers-oauth-provider` 1.4 (KV binding `OAUTH_KV`).
- Every tool wraps one route of the shared API contract (`shared/src/api.ts`) and calls the existing handler in-process
  (`callRoute` in `server.ts`), so validation, workflow rules, permission checks and GitHub calls are exactly the app's.

## Endpoints

| Path | What |
| --- | --- |
| `POST /mcp` | MCP endpoint (bearer token). Without a valid token: `401` with `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"`. |
| `GET /.well-known/oauth-protected-resource/mcp` | Protected resource metadata (RFC 9728). |
| `GET /.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414). |
| `POST /oauth/register` | Dynamic client registration (RFC 7591). |
| `GET/POST /oauth/authorize` | Our consent screen (sign-in required, CSRF token, cannot be framed). |
| `GET /api/auth/callback` (state starts with `mcp.`) | The connection's own GitHub authorization comes back here: the app's registered callback, told apart from sign-in by its state. GitHub refused the sub-path `/api/auth/callback/mcp` on real use. |
| `POST /oauth/token` | Code exchange, refresh (rotating, reuse detection), revocation (RFC 7009). |
| `GET /api/mcp/grants`, `POST /api/mcp/grants/:id/revoke` | Connected apps page (session cookie; revoke needs `X-Boardapp: 1`). |

## Scopes

| Scope | Allows |
| --- | --- |
| `read` | list, get, search, item history, reports and Summary (burndown too), dashboards, notifications and their preferences and rules, saved filters and subscriptions, stars, templates, work log and time report, attachments download, deployments |
| `write` | create, edit, move, merge, comment, sprints (create, edit, start, complete), versions and components (create, edit), links, sub-tasks, votes, watchers, covers, work log, attachments upload and delete, archive, branch; the person's own stars, saved filters, filter emails, private dashboards, notification preferences and templates |
| `admin` | space and board settings, workflow (statuses), priorities, labels, repositories, custom fields, organization work types, automation (consent and rules), notification rules, time recount, create, adopt and remove spaces, delete and transfer items, delete sprints, versions, components |

`admin` includes `write`, `write` includes `read`. The consent screen offers read and write ticked; admin is never pre-ticked,
even when the client asks for it. The person can also limit the connection to chosen spaces.

## Tools (127: read 44, write 56, admin 27)

Every route of the API contract has a tool unless there is a reason not to: the route-to-tool table and those reasons
are in [mcp-coverage.md](mcp-coverage.md) (135 routes, 116 with a tool, 19 without), and
`worker/test/mcp/coverage.test.ts` fails when a new route has neither. Tools marked * are destructive: annotated
`destructiveHint`, and they only describe what would happen unless called with `confirm: true`. Four more ask for
`confirm: true` only when the call would remove something (`destructiveWhen`, added by the 2026-12-10 audit): `set_labels`
with a delete op, `set_priorities` and `edit_custom_field` with `body.deletes`, and `batch_update` with a transfer op.
Read tools are annotated `readOnlyHint`. Arguments: the route's path ids at the top level (`sid`, `iid`, `spid`, `cid`, `fid`,
`did`, `tid`, `id`...), plus `query` (paging and filters) and `body` (the route's own fields, checked by the route's zod
schema) where the route has them. Each tool's own description (in `tools/list`) says which body fields it takes. Tools
marked (new) were added on 2026-12-10 for full app coverage.
### Spaces and space settings

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_spaces` | read | List spaces |
| `get_space` | read | Get a space |
| `get_me` | read | Who am I (new) |
| `list_repos` | read | List your repositories (new); not for space-limited connections |
| `create_space` | admin | Create a space (new); not for space-limited connections |
| `adopt_space` | admin | Adopt a Project as a space (new); not for space-limited connections |
| `delete_space`* | admin | Remove a space from the app (new) |
| `update_space_config` | admin | Change space settings |
| `set_statuses` | admin | Set workflow statuses |
| `set_priorities` | admin | Set priorities |
| `set_labels` | admin | Set labels |
| `set_space_repos` | admin | Set space repositories |
| `list_members` | read | List space members |
| `list_labels` | read | List labels |
| `list_work_types` | read | List work types |
| `list_org_work_types` | read | List organization work types (new) |
| `create_org_work_type` | admin | Create an organization work type (new) |
| `edit_org_work_type` | admin | Edit an organization work type (new) |
| `list_custom_fields` | read | List custom fields |
| `create_custom_field` | admin | Create a custom field |
| `edit_custom_field` | admin | Edit a custom field |
| `delete_custom_field`* | admin | Delete a custom field |
| `list_space_templates` | read | List space templates (new) |
| `save_space_template` | write | Save a space as a template (new) |
| `delete_space_template`* | write | Delete a space template (new); not for space-limited connections |

### Board, backlog and list

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_items` | read | List board and backlog items |
| `list_archived_items` | read | List archived items |
| `search_items` | read | Search items |
| `rank_item` | write | Rank an item |
| `batch_update` | write | Bulk change items |
| `merge_items`* | write | Merge items |
| `set_card_cover` | write | Set a card cover |

### Item view and editor

| Tool | Scope | What it does |
| --- | --- | --- |
| `get_item` | read | Get an item |
| `get_item_by_number` | read | Get an item by number |
| `get_item_history` | read | Get item history (new) |
| `create_item` | write | Create an item |
| `update_item` | write | Update an item |
| `set_item_fields` | write | Set board fields |
| `set_start_date` | write | Set start date |
| `set_custom_field` | write | Set a custom field |
| `add_child` | write | Add a sub-task |
| `remove_child`* | write | Remove a sub-task link |
| `add_blocked_by` | write | Add a blocking link |
| `remove_blocked_by`* | write | Remove a blocking link |
| `add_relates` | write | Add a relates link |
| `close_item` | write | Close or reopen an item |
| `archive_item`* | write | Archive an item |
| `restore_item` | write | Restore an archived item |
| `transfer_item`* | admin | Transfer an item |
| `delete_item`* | admin | Delete an item |
| `get_item_social` | read | Get votes and watchers |
| `vote_item` | write | Vote |
| `unvote_item` | write | Remove vote |
| `watch_item` | write | Watch an item |
| `unwatch_item` | write | Stop watching |
| `add_watcher` | write | Add a watcher |
| `remove_watcher`* | write | Remove a watcher |
| `get_development` | read | Get linked pull requests and branches |
| `get_deployments` | read | Get deployments (new) |
| `create_branch` | write | Create a branch |

### Comments

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_comments` | read | List comments |
| `add_comment` | write | Add a comment |
| `edit_comment` | write | Edit a comment |
| `delete_comment`* | write | Delete a comment |
| `react_comment` | write | React to a comment |
| `unreact_comment` | write | Remove a reaction |

### Attachments

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_attachments` | read | List attachments |
| `list_space_attachments` | read | List attachments in a space |
| `get_attachment` | read | Get an attachment |
| `upload_attachment` | write | Upload an attachment |
| `delete_attachment`* | write | Delete an attachment |

### Work log and time tracking

| Tool | Scope | What it does |
| --- | --- | --- |
| `get_work_log` | read | Get the work log |
| `log_work` | write | Log work |
| `edit_work_log` | write | Edit a work log entry (new) |
| `delete_work_log`* | write | Delete a work log entry (new) |
| `set_estimate` | write | Set the original estimate |
| `recount_work_log` | admin | Recount time totals (new) |
| `time_report` | read | Time report |

### Sprints, versions and components

| Tool | Scope | What it does |
| --- | --- | --- |
| `create_sprint` | write | Create a sprint |
| `edit_sprint` | write | Edit a sprint |
| `start_sprint` | write | Start a sprint |
| `complete_sprint`* | write | Complete a sprint |
| `delete_sprint`* | admin | Delete a sprint |
| `list_versions` | read | List versions |
| `create_version` | write | Create a version |
| `edit_version` | write | Edit a version |
| `delete_version`* | admin | Delete a version |
| `list_components` | read | List components |
| `create_component` | write | Create a component |
| `edit_component` | write | Edit a component |
| `delete_component`* | admin | Delete a component |

### Reports, Summary and dashboards

| Tool | Scope | What it does |
| --- | --- | --- |
| `report_summary` | read | Report summary |
| `report_history` | read | Report history |
| `report_velocity` | read | Velocity per sprint |
| `report_cycle_time` | read | Cycle time |
| `report_time_in_status` | read | Average time in each status |
| `report_workload` | read | Workload by assignee |
| `report_cumulative_flow` | read | Cumulative flow |
| `report_burndown` | read | Sprint burndown |
| `dashboard_list` | read | List dashboards |
| `dashboard_get` | read | Get a dashboard |
| `save_dashboard` | write | Save a private dashboard (new) |
| `delete_dashboard`* | write | Delete a private dashboard (new) |

### Navigation: stars and saved filters

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_stars` | read | List starred spaces and items |
| `star` | write | Star a space or item (new) |
| `unstar` | write | Remove a star (new) |
| `list_saved_filters` | read | List saved filters |
| `create_saved_filter` | write | Save a filter (new) |
| `update_saved_filter` | write | Change a saved filter (new) |
| `delete_saved_filter`* | write | Delete a saved filter (new) |
| `list_filter_subscriptions` | read | List filter subscriptions (new) |
| `subscribe_filter` | write | Email a filter (new) |
| `unsubscribe_filter`* | write | Stop emailing a filter (new) |

### Notifications

| Tool | Scope | What it does |
| --- | --- | --- |
| `list_notifications` | read | List notifications |
| `mark_notifications_read` | write | Mark notifications read |
| `get_notification_prefs` | read | Get notification preferences (new) |
| `set_notification_prefs` | write | Set notification preferences (new); not for space-limited connections |
| `get_notification_rules` | read | Get notification rules (new) |
| `set_notification_rules` | admin | Set notification rules (new) |

### Automation

| Tool | Scope | What it does |
| --- | --- | --- |
| `get_automation` | read | Get automation state |
| `enable_automation` | admin | Run automation as me |
| `disable_automation`* | admin | Turn automation off |
| `list_automation_rules` | admin | List automation rules |
| `create_automation_rule` | admin | Create an automation rule |
| `update_automation_rule` | admin | Change an automation rule |
| `delete_automation_rule`* | admin | Delete an automation rule |
| `dry_run_automation_rule` | admin | Dry-run an automation rule |

### Details

- **reports (read):** `report_velocity` (committed and completed items and points per started sprint, average cycle
  time), `report_cycle_time` (items completed in the range: average, median, 85th percentile, per sprint, the 20 slowest),
  `report_time_in_status` (average days per status), `report_workload` (items and points per assignee, split by
  status), `report_cumulative_flow` (items per status at the end of each day). Same numbers as the Reports tab: they
  run the shared functions in `shared/src/reports/aggregate.ts` over `GET /spaces/:sid` (statuses, sprints),
  `GET /spaces/:sid/items` (5 pages, 500 items) and, except workload, `GET /spaces/:sid/reports/history` (2 pages,
  about 400 items, 12 GitHub calls). `query` (all optional): `range` = `this-sprint`, `last-sprint`, `7d`, `30d`
  (default), `90d` or `custom` with `from` and `to` (`YYYY-MM-DD`, 120 days at most); filters `sprint`, `type`,
  `assignee`, `status`, `priority`, `label` as comma-separated ids or names (`@me`, `@none`), and `not-<filter>` for
  "is not". Range and unknown keys are checked before any GitHub call. Results say `truncated` when the space has more
  items than one call reads, and `someHistoryCut` when an issue had more than 100 timeline events. Sprint titles,
  status names and item titles come back as `untrusted_text`.
- **burndown (read, round 4):** `report_burndown` runs `sprintBurndown` from `shared/src/reports/burndown.ts` over the
  same three routes (history included, so done dates are right) with the space's working days
  (`config.workingDays`, every day when unset): remaining work at the end of each working day, the ideal line, scope
  added after the start, and the totals. `query`: `sprint` (id or name; default the active sprint, else the latest
  started one), `unit` = `points` (default) or `count`, and the filters above except `range`, `from` and `to` (refused).
- **dashboards (read, round 4):** `dashboard_list` gives the space's shared dashboards (from the space config) and the
  caller's private ones (`GET /spaces/:sid/dashboards`, D1): id, name, `shared`, widget count and kinds.
  `dashboard_get` takes `did` and returns one dashboard with its widgets (kind, range, filters, query, sprint). Names,
  widget titles, queries and filter names come back as `untrusted_text`. The assistant runs a widget with the report
  tools or `search_items`.
- **full coverage (2026-12-10):** `get_item_history` returns the item's History tab alone (status changes plus the
  other events, including the field changes the app records in D1: priority, story points, sprint, due and start
  dates, estimate, custom fields), oldest first. `report_summary` now also has the Summary tab's tiles (done, updated
  and created in the last 7 days, open items due in the next 7), the status category counts and the work type
  counts. `star` and `unstar` take `sid` and `body { kind, targetId }`; the space is filled in from `sid`.
  `create_space` answers with its steps; when one failed, call it again with `body.spaceId` to resume. Saved filters,
  filter subscriptions, notification preferences, stars, templates and private dashboards belong to the person (D1)
  and need the write scope to change.

The automation rule tools (round 4) read the space's rules with `GET /spaces/:sid/automation-rules` and save the
whole list with `PUT` (the route's schema, admin check and 20-rule limit decide): create adds one (an `id` is made up
when left out; an existing id is `conflict`), update merges `body` into rule `ruleId`, delete removes it (needs
`confirm: true`). `dry_run_automation_rule` calls the dry-run route, which changes nothing. They are admin tools even
for reading, since rules act for people in the space. Read-then-save has no revision check, like the app's own Rules
screen: the last save wins.

Every result has a short text line plus `structuredContent` `{ untrusted_data_note, result }`. Every string people write
(titles, descriptions, comments, names, labels, file names, queries) is wrapped as `{ "untrusted_text": "..." }`.

## Connect

**Claude Code, local** (`pnpm dev:api` or `pnpm dev` running on port 8787, signed in to the app in the browser first):

```sh
claude mcp add --transport http boardapp http://localhost:8787/mcp
```

Then run `/mcp` in Claude Code and pick `boardapp` to authenticate: the browser opens our consent screen, then GitHub's
authorization, then returns to Claude Code. The local GitHub OAuth app needs no change (the callback is a sub-path).

**claude.ai or Claude Desktop, after deployment:** Settings, Connectors, Add custom connector, URL
`https://boardapp.<subdomain>.workers.dev/mcp` (the public https URL; claude.ai cannot reach localhost). Connect, sign
in, approve. Other clients: any MCP client with OAuth and dynamic client registration, pointed at that URL.

Production needs the KV namespace (replica/deploy.md, step 2b) and migration `0004_mcp.sql` applied.

## Revoke

Profile menu, **Connected apps**: each connection with its scopes, spaces, created and last used times, the newest 100
calls (tool, ids, which fields, result), and **Revoke**. Revoking sets `revoked_at` in D1 (every MCP call re-reads the
row, so the next call is refused with 401) and revokes the grant's tokens in KV. Signing out of the app does not revoke
connections; deleting the account removes them (foreign key cascade). Audit rows are kept 90 days (daily cron).

## Threat model

| Threat | Mitigation | Test |
| --- | --- | --- |
| Token theft from the client or logs | Access tokens live 1 hour, bound to the `/mcp` resource (RFC 8707 audience); refresh tokens rotate; KV stores only hashes. The assistant never sees a GitHub token. | oauth: expired token, other resource, `/api` refuses MCP tokens |
| Refresh token replay | A refresh token used twice revokes the whole grant (D1 and KV), so the thief and the client both lose it. | oauth: reuse revokes the grant |
| Authorization code interception | PKCE S256 required for every client, `plain` and missing PKCE refused; codes single use, short lived. | oauth: missing, plain, wrong verifier, reused and unknown code |
| Open redirect / code leak to another URI | Exact redirect URI match; registration accepts only https or http on localhost / 127.0.0.1 (no fragments, credentials, other schemes). | oauth: wrong and extra redirect URIs, registration |
| Consent CSRF and clickjacking | Signed-in session required; CSRF token in an encrypted, HttpOnly, SameSite=Lax cookie bound to the user; `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `no-store`. | oauth: no sign-in, no or wrong CSRF, frame headers |
| Connecting someone else's GitHub | The GitHub account authorized for the connection must be the signed-in person's. | oauth: other GitHub account refused |
| Sharing a browser session's token | Each connection gets its own GitHub token (separate GitHub authorization with PKCE), AES-256-GCM with `SESSION_KEY` in `mcp_grants`; refreshed with its own refresh token. | tools: GitHub sees the grant's token |
| Over-reach by the assistant | Scopes checked on every call against both the grant row and the token; space allow-list on every tool that names a space, and for space-limited grants every item, link target (also `parentId` and `duplicateOf`), bulk op and its move target space (`toSid`), item star, comment and attachment repo must be inside an allowed space, and saved filters and their email subscriptions must belong to one; search and lists are cut to those spaces; tools that reach beyond one space (repositories, new spaces, account-wide preferences, templates) and "mark all notifications read" are refused. | tools: per-category scope tests, allow-list sweep over every spaced tool, containment tests; coverage: new tools' reach |
| Permission bypass | GitHub decides: calls use the person's own (connection's) token, so a person without write access gets GitHub's refusal. | tools: GitHub refusal passes through |
| Prompt injection in board content | User-written text only inside `untrusted_text`; server instructions and every tool description say it is data; tools never act on returned text; destructive tools need `confirm: true`, otherwise they only describe. | tools: injection via saved filter and via an item title; confirm sweep |
| Secret leakage | Errors are our own codes and short messages (no stacks); every tool result is scrubbed of the grant's GitHub token and any token-shaped text (GitHub error text can echo headers), error results also of long hex and base64 runs, with the helper in `worker/src/redact.ts` that the app API's error bodies use too; audit rows hold ids and field names only, never values or file contents. | tools: leak sweep over every tool and error path with a hostile GitHub that echoes the Authorization header |
| DNS rebinding / browser attacks on `/mcp` | Browser `Origin` must be our `APP_URL` origin (requests without Origin, from CLI and servers, pass); bearer header only, no cookies. | tools: bad Origin 403 |
| Resource exhaustion | `/mcp` body cap 14 MB (413); arguments 64 KB except uploads; per connection 60 calls a minute (memory, per isolate) and 1,000 a day (D1 audit count); per IP 10 a minute on `/oauth/register`, 60 on `/oauth/token`, 30 on `/oauth/authorize` and the GitHub callback. | tools and oauth: per-grant, daily, per-IP registration and token limits |
| SSRF | No tool fetches a URL; attachments come from our own route by owner/repo/number/file name (regex-checked). | (by construction) |
| Revocation lag | D1 is checked on every call and refresh, so revoke is immediate. | tools: revoked grant 401 on the next call |

## Limits and not done

- The per-minute limits use the isolate's memory (same approach and caveat as `ratelimit.ts`); the daily limit is global.
- `clone` and `split` have no route in the API contract (the app composes them from create plus edits), so the assistant
  does the same with `create_item` and `update_item`. Same for "run saved filter": `list_saved_filters` then `search_items`.
- Comment tools take the item (`iid`) as a check only when the connection is limited to spaces; the comment routes
  themselves are not space-scoped.
- Tools with extra ids beyond the route's path (`dashboard_get` `did`, rule tools `ruleId`) declare them in `ToolDef.args`;
  the scope, allow-list, confirm, injection and leak sweeps in `worker/test/mcp/tools.test.ts` loop over `TOOLS`, and
  their `argsFor` fills these ids, so every new tool is covered. `worker/test/mcp/coverage.test.ts` checks the
  route coverage and the new tools' space limits; `worker/test/mcp/e2e.test.ts` runs a sample of them end to end
  through `/mcp` with a connection made by the real OAuth flow (GitHub mocked).
- Scope refusals (`insufficient_scope`) and argument errors are not written to the audit log: nothing ran.
- Client ID Metadata Documents are off (needs the `global_fetch_strictly_public` flag); clients use dynamic registration.
