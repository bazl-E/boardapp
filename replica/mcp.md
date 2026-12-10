# MCP server: AI assistants in the board app

Date: 2026-12-09 (MCP worker). Code: `worker/src/mcp/`, tests: `worker/test/mcp/`, shared types: `shared/src/mcp/types.ts`,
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
| `read` | list, get, search, reports (burndown too), dashboards, notifications, saved filters, attachments download |
| `write` | create, edit, move, comment, sprints (create, edit, start, complete), versions and components (create, edit), links, sub-tasks, votes, watchers, attachments upload and delete, archive, branch |
| `admin` | space and board settings, workflow (statuses), priorities, labels, repositories, custom fields, automation (consent and rules), delete and transfer items, delete sprints, versions, components |

`admin` includes `write`, `write` includes `read`. The consent screen offers read and write ticked; admin is never pre-ticked,
even when the client asks for it. The person can also limit the connection to chosen spaces.

## Tools (89: read 31, write 38, admin 20)

Tools marked * are destructive: annotated `destructiveHint`, and they only describe what would happen unless called with
`confirm: true` (16 tools, `set_statuses` included since the 2026-12-10 audit). Four more ask for `confirm: true` only when the call would remove something (`destructiveWhen`): `set_labels` with a delete op, `set_priorities` and `edit_custom_field` with `body.deletes`, and `batch_update` with a transfer op. Read tools are annotated `readOnlyHint`. Arguments: the route's path ids at the top level
(`sid`, `iid`, `spid`, `cid`, `fid`...), plus `query` (paging and filters) and `body` (the route's own fields, checked by
the route's zod schema) where the route has them.

- **read:** `list_spaces`, `get_space` (board columns, sprints, workflow, settings), `list_items` (board and backlog, paged),
  `get_item_by_number`, `list_archived_items`, `list_members`, `list_labels`, `list_work_types`, `list_components`,
  `list_versions`, `list_custom_fields`, `get_automation`, `search_items` (query language; also runs a saved filter's
  query), `get_item` (with links, sub-tasks), `list_comments`, `get_item_social` (votes, watchers), `list_attachments`,
  `get_attachment` (base64, 5 MB at most, images as image content), `get_development` (linked PRs, branches),
  `report_summary` (counts by status, priority, assignee, open vs done, points), `report_history` (status, close,
  reopen and assignment events, from the reports worker's route), the six report tools below, `dashboard_list`,
  `dashboard_get`, `list_notifications`, `list_saved_filters` (yours and the ones shared with you), `list_stars`
  (starred spaces and items), `list_space_attachments` (every attachment in a space).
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
- **write:** `create_item`, `update_item` (title, description, status, assignees, priority, labels, sprint, points, due
  date, components, fix version, flag), `set_item_fields` and `rank_item` (both take an optional
  `body.transition` = `{ resolution, comment, assignee }` for a status move whose workflow transition rule needs
  fields; a missing field is `workflow_fields` with `details.missing`, a move a rule keeps from the person is
  `workflow_forbidden`; `batch_update` also takes the `transfer` op), `set_start_date`, `set_custom_field`,
  `add_child`, `add_blocked_by`, `add_relates`, `close_item` (resolution, or reopen), `restore_item`, `vote_item`,
  `unvote_item`, `watch_item`, `unwatch_item`, `add_watcher`, `create_branch`, `batch_update`, `upload_attachment`
  (base64, 10 MB, the app's type and content checks), `add_comment`, `edit_comment`, `react_comment`, `unreact_comment`,
  `create_sprint`, `edit_sprint`, `start_sprint`, `complete_sprint`*, `create_version`, `edit_version`,
  `create_component`, `edit_component`, `mark_notifications_read`, `archive_item`*, `remove_child`*,
  `remove_blocked_by`*, `remove_watcher`*, `delete_comment`*, `delete_attachment`*.
- **admin:** `update_space_config`, `set_statuses`, `set_priorities`, `set_labels`, `set_space_repos`,
  `create_custom_field`, `edit_custom_field`, `list_automation_rules`, `create_automation_rule`,
  `update_automation_rule`, `delete_automation_rule`*, `dry_run_automation_rule`, `enable_automation`, `disable_automation`*, `transfer_item`*,
  `delete_item`*, `delete_sprint`*, `delete_version`*, `delete_component`*, `delete_custom_field`*.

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
| Over-reach by the assistant | Scopes checked on every call against both the grant row and the token; space allow-list on every tool that names a space, and for space-limited grants every item, link target (also `parentId` and `duplicateOf`), bulk op, bulk move target space (`toSid`), comment and attachment repo must be inside an allowed space, and "mark all notifications read" is refused; search and lists are cut to those spaces. | tools: per-category scope tests, allow-list sweep over every spaced tool, containment tests |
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
  their `argsFor` fills these ids, so every new tool is covered.
- Client ID Metadata Documents are off (needs the `global_fetch_strictly_public` flag); clients use dynamic registration.
