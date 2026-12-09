# Architecture: the board app (a rebuild of Jira's board and work-management features on GitHub)

The app's own name comes from replica-brand. Until then the code uses the working name `boardapp`.

Date: 2026-12-09. Reads [recon.md](recon.md), [features.csv](features.csv), [github-api-notes.md](github-api-notes.md).

## Principles

1. **GitHub is the database for work.** Issues, types, statuses, priorities, sprints, ranks, comments, labels, versions and links are all stored in GitHub. If our app disappeared tomorrow, the team's work would still be in GitHub.
2. **$0 to run.** Everything fits Cloudflare's free plan (limits checked 2026-12-09, table below).
3. **The GitHub token never reaches the browser.** The Worker keeps it encrypted and makes GitHub calls for the user.
4. **Live events are hints, not data.** The server tells open boards "item X changed"; each browser refetches it with its own access, so nobody sees an item they can't open on GitHub.
5. **Familiar layout, own look.** Screens follow Jira's layout and interaction patterns so Jira users feel at home, but the name, logo, icons, colors, font, illustrations and wording are our own. No Atlassian assets or design-system code are copied.

## Stack

| layer | choice | why |
| --- | --- | --- |
| web | Svelte 5 + SvelteKit 2, `adapter-static` (single-page app), TypeScript strict | small bundles and fast updates; static output is served free |
| styling | Tailwind CSS v4 with tokens from replica-design; Bits UI (headless, accessible) for menus, dialogs, selects | own visual identity on top of accessible behaviour |
| board UX | `svelte-dnd-action` (drag and drop with keyboard support), `@tanstack/svelte-query` (cache, optimistic updates), `@tanstack/svelte-virtual` (long backlogs) | instant-feeling moves, large lists |
| icons and font | Lucide icons (ISC licence) and our own work-type/priority icons; an open-source font picked in replica-design | no Atlassian icons or fonts |
| API | one Cloudflare Worker, TypeScript, Hono | runs on the free plan, same origin as the app |
| live updates | Durable Object `SpaceRoom` per space, WebSocket Hibernation API, SQLite-backed (free plan) | one room per board, idle sockets cost nothing |
| database (ours) | Cloudflare D1 (SQLite), 10 tables in [schema.sql](schema.sql) | only what GitHub can't hold: sessions, push, notifications, watchers, personal filters, webhook routing |
| work data | GitHub: issues, issue types, sub-issues, dependencies, labels, milestones, Projects v2 fields | see "How Jira maps onto GitHub" |
| auth | GitHub OAuth app, web flow with PKCE, code exchanged in the Worker; scopes `repo project read:org read:user user:email` | only OAuth apps can reach personal-account Projects (github-api-notes #4) |
| payments | none | free product for now |
| email | none in v1 | browser push and in-app inbox instead |
| jobs | one Cron Trigger (daily cleanup) | free plan allows 5 |
| files | none in v1 (attachments are a could-have: commit to an `attachments` branch) | GitHub has no upload API |
| hosting | a single Worker with Static Assets (the SPA) on `*.workers.dev` or a custom domain | static asset requests are free and unlimited; one deploy, one origin, simple cookies |
| tests | Vitest (shared + Worker via `@cloudflare/vitest-pool-workers`), Playwright end-to-end against a test repo | |
| repo layout | pnpm workspace: `app/`, `worker/`, `shared/`, `e2e/`, `replica/`, `wrangler.jsonc` | `shared/` holds types, zod schemas, the config codec and the query language, used by both sides |

This replaces "Cloudflare Pages" from earlier: Cloudflare now serves static sites from a Worker with Static Assets, which costs the same ($0) and keeps the app and the API on one origin.

### Free-plan budget (checked on Cloudflare's docs, 2026-12-09)

| limit (free plan) | value | how we stay inside it |
| --- | --- | --- |
| Worker requests | 100,000 / day | static files don't count; about 650 API calls per active user per day, so roughly 150 daily active users |
| Worker CPU | 10 ms per request (network waits don't count) | stream GitHub read responses straight through; shape data in the browser |
| Subrequests | 50 per request | no request makes more than ~15 GitHub calls; bulk work is split into batches the browser sends one at a time |
| Durable Objects | 100,000 requests / day, 13,000 GB-s / day, SQLite only | hibernating sockets; small hint messages |
| D1 | 5M rows read and 100k rows written / day, 5 GB | `last_seen_at` written at most hourly; notifications folded per burst |
| Cron Triggers | 5 per account | one daily job |
| Static assets | unlimited requests, 20,000 files, 25 MiB each | the built SPA is a few hundred files |

Going past this costs $5 a month (Workers Paid), which lifts every limit above.

## How Jira maps onto GitHub

| Jira concept | stored in GitHub as | notes |
| --- | --- | --- |
| Space (project) | one **GitHub Project (v2)** owned by a user or org, with one or more linked repos | key (e.g. `APP`) and settings live in the space config block |
| Board | an entry in the space config (filter, columns, swimlanes, custom filters, card layout, estimation) over the Project's items | a space can have several boards, like Jira |
| Work item | **issue** in one of the linked repos, added to the Project | key shown as `APP-123` = space key + issue number (numbers are per repo, so multi-repo spaces show `APP-web-123`) |
| Work type (epic, story, task, bug, subtask) | **issue type** | fallback to `type:` labels where the owner has no issue types |
| Parent / child | **sub-issues** | 100 children, 8 levels; hierarchy rules enforced in the app |
| Status | option of the Project's **Status** single-select field | category (to do / in progress / done) in config; moving to a done status closes the issue, leaving it reopens |
| Workflow transitions | config only | enforced in our app; edits made on github.com are not restricted |
| Priority | Project single-select field **Priority** | Highest, High, Medium, Low, Lowest by default |
| Sprint | Project **iteration** field **Sprint** | state (future / active / closed), goal and completion time in config |
| Rank | Project item **position** | one global order, like Jira's rank |
| Story points | Project number field **Story points** | |
| Due date | Project date field **Due date** | |
| Assignee / reporter | issue assignees / issue author | GitHub allows several assignees; the first is shown as primary |
| Labels | GitHub labels | created in every linked repo |
| Component | label `component:<name>` | lead and default assignee in config |
| Flag | label `flagged` | plus an optional comment |
| Fix version | **milestone** (same title in each linked repo) | released = closed |
| Blocks / is blocked by | **issue dependencies** | 50 per type |
| Duplicates | close as duplicate (`state_reason: duplicate`) | |
| Relates to | a comment mentioning the other issue, which creates GitHub's cross-reference on both | other link types are could-haves |
| Resolution | `state_reason` (completed, not planned, duplicate) | |
| Comment, @mention, reactions | issue comments, GitHub mentions and reactions | rendered with GitHub's own `bodyHTML` |
| History | GraphQL timeline (status changes, assignments, labels, closes) | other Project field changes are not recorded by GitHub |
| Watchers, notifications | our D1 tables + Web Push | GitHub has no API to subscribe a user to an issue |
| Permissions | GitHub repo and Project roles | read-only users can view and comment only |

### The space config block

Space and board settings are stored inside GitHub, in the Project's README, as a hidden block under a short human note:

```
This project is managed by boardapp. Edit settings in the app, not here.
<!-- boardapp:config
{"v":1,"rev":12,"key":"APP","name":"Mobile app","defaultRepo":"R_kgDO...",
 "fields":{"status":"PVTSSF_...","priority":"...","sprint":"...","points":"...","due":"..."},
 "statusMeta":{"<optionId>":{"category":"inprogress"}},
 "workflow":{"mode":"free","transitions":[],"global":[]},
 "workTypes":{"mode":"native","levels":{"Epic":1,"Story":0,"Task":0,"Bug":0,"Subtask":-1}},
 "boards":[{"id":"b1","name":"APP board","type":"scrum","filter":"","columns":[{"name":"To Do","statuses":["<optionId>"],"min":null,"max":null}],
            "swimlanes":{"by":"none"},"customFilters":[],"card":{"fields":[],"colorBy":"none"},"estimation":"points","kanbanBacklog":false}],
 "sprints":{"<iterationId>":{"state":"active","goal":"Ship login","completedAt":null}},
 "components":{},"sharedFilters":[],"automation":{"prOpened":null,"prMerged":null}}
-->
```

- The codec lives in `shared/config.ts` with a zod schema; `--` inside JSON strings is escaped so the comment can't break.
- Writes are read-modify-write with a `rev` check: read the README, refuse if `rev` moved, write `rev + 1`, read back to confirm. Settings change rarely, so this is enough.
- **To verify in the vertical slice:** the README size limit. If it is too small, the fallback is a JSON file on an orphan branch (`boardapp-config`) of the space's main repo, which also gives conflict detection through file SHAs.

## Schema

Tables: 10, in [schema.sql](schema.sql) (D1 migration `0001_init.sql`). Access rules: data-layer checks (D1 has no row level security). Every query on a user-owned table filters by the session's `user_id`, and every GitHub call uses the signed-in user's own token.

| table | holds | owner |
| --- | --- | --- |
| users | GitHub identity | itself |
| sessions | hashed session id, encrypted GitHub token, expiry | user |
| spaces | lookup: Project id, owner, key, sync mode | creator (nullable) |
| space_repos | repos per space, webhook ids, for routing | space |
| push_subscriptions | browser push endpoints | user |
| notification_prefs | which events, muted spaces | user |
| watches | who watches which issue | user |
| notifications | inbox rows, folded per burst | user |
| saved_filters | personal filters | user |
| webhook_deliveries | delivery ids for idempotency | system |

Hard constraints: webhook delivery ids are a primary key (insert-or-ignore makes reprocessing safe); push endpoints are unique; one watch row per user and issue; filter names unique per user.

## API

All routes are under `/api`, same origin as the app. Session cookie: `__Host-session`, HttpOnly, Secure, SameSite=Lax. Every mutating route also requires the `X-Boardapp: 1` header (blocks cross-site form posts). Inputs are validated with zod schemas from `shared/`. "Reader / writer / admin" means the user's GitHub permission on the Project and the item's repo, checked by GitHub itself on each call.

### Auth (F01)

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /auth/login | start GitHub OAuth (state + PKCE S256) | anyone | `next` | 302 to GitHub | F01 |
| GET /auth/callback | exchange code with the client secret, upsert user, create session, set cookie | GitHub redirect | `code`, `state` | 302 to `next` | F01 |
| POST /auth/logout | revoke the session | signed in | | 204 | |
| GET /me | user, granted scopes, orgs (and orgs that block the app) | signed in | | Me | all |
| DELETE /me | delete our rows for the user and revoke the GitHub grant | signed in | confirm | 204 | |

### Spaces and settings

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /spaces | spaces the user can open | signed in | | Space[] | F01 |
| GET /repos | repos the user can push to, searchable | signed in | `q`, `owner` | Repo[] | F01 |
| POST /spaces | create Project, link repos, create fields (Status, Priority, Sprint, Story points, Due date), write config, register webhooks when admin. Each step idempotent, resumable with `spaceId` | signed in, push on repos | name, key, owner, repoIds, template | Space + step log | F01, F02 |
| POST /spaces/adopt | take over an existing GitHub Project | Project admin | projectId, key | Space | F02 |
| GET /spaces/:sid | config, field ids and options, repos, viewer permission | reader | | SpaceDetail | all |
| PATCH /spaces/:sid/config | change boards, workflow, filters, components meta (rev-checked) | admin | partial config, rev | config | F03 |
| PUT /spaces/:sid/repos | link or unlink repos | admin | repoIds | Repo[] | S23 |
| PUT /spaces/:sid/statuses | replace the Status option list, keeping ids; deleting a status needs a `moveTo` mapping, done first in batches | admin | options[], moves | Status[] | F03 |
| PUT /spaces/:sid/priorities | same for Priority | admin | options[] | Priority[] | S23 |
| GET, PUT /spaces/:sid/labels | list, create, rename, delete labels in every linked repo | writer | label ops | Label[] | S23 |
| GET /spaces/:sid/work-types | native issue types or the label fallback | reader | | WorkType[] | F08 |
| GET, POST, PATCH, DELETE /spaces/:sid/components | component labels plus config meta | admin | name, lead | Component[] | S21 |
| GET, POST, PATCH, DELETE /spaces/:sid/versions | milestones with the same title in each linked repo | writer | title, description, dueOn, state | Version[] | F13 |
| GET /spaces/:sid/members | assignable users across linked repos (pickers, @mentions) | reader | `q` | User[] | F06, F08 |

### Work items

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /spaces/:sid/items | all Project items with fields, 100 per page (GraphQL streamed through) | reader | `cursor` | items, cursor | F04, F06 |
| POST /spaces/:sid/items | create issue, add to Project, set type and fields, set parent | writer | repo, type, title, body, fields, parentId, clientRequestId | Item | F08, F09 |
| GET /items/:iid | detail: body and bodyHTML, parent, children, dependencies, cross-references, timeline | reader | | ItemDetail | F06 |
| PATCH /items/:iid | title, body, assignees, labels, milestone, type | writer (triage for labels and assignees) | partial | Item | F06 |
| PATCH /items/:iid/fields | set Status, Priority, Sprint, Story points or Due date; done-category status closes, leaving it reopens | writer | field, value | Item | F04, F06 |
| POST /items/:iid/rank | reorder (after another item), optionally with a status change (board drag) | writer | afterItemId, statusOptionId | Item | F04, F06 |
| POST /items/:iid/children | add a sub-issue | writer | childId | ok | F09 |
| DELETE /items/:iid/children/:cid | remove a sub-issue | writer | | ok | F09 |
| POST, DELETE /items/:iid/blocked-by | add or remove a dependency | writer | issueId | ok | F10 |
| POST /items/:iid/relates | post the cross-reference comment | writer | issueId | ok | F10 |
| POST /items/:iid/close | close with a resolution (completed, not planned, duplicate of) | writer | reason, duplicateOf | Item | F06 |
| POST /items/:iid/transfer | move to another repo in the space | admin on both repos | repoId | Item | could |
| DELETE /items/:iid | delete the issue (GitHub allows repo admins only) | admin | | 204 | should |
| GET, POST /items/:iid/comments | list (paged) or add a comment | reader | body | Comment | F06 |
| PATCH, DELETE /comments/:cid | edit or delete a comment | author or admin | body | Comment | F06 |
| POST /comments/:cid/reactions | react | reader | content | ok | could |
| PUT, DELETE /items/:iid/watch | watch or unwatch | reader | | ok | F14 |
| POST /batch | up to 10 field, rank, label or assignee operations as one aliased GraphQL request | per operation | ops[] | results[] | F07, F12 |
| POST /markdown | render a preview with GitHub's renderer | signed in | text, repo | html | F08 |

### Sprints

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| POST /spaces/:sid/sprints | add an iteration (existing ids resent) and its config entry | admin | name, start, duration | Sprint | F04 |
| PATCH /spaces/:sid/sprints/:spid | rename, change dates or goal | admin | name, start, end, goal | Sprint | F04 |
| DELETE /spaces/:sid/sprints/:spid | delete a future sprint; its items return to the backlog | admin | | 204 | F04 |
| POST /spaces/:sid/sprints/:spid/start | set dates and mark active; refuses if another is active (unless parallel sprints) | admin | name, start, end, goal | Sprint | F05 |
| POST /spaces/:sid/sprints/:spid/complete | mark closed and return the open items plus the target; the browser then moves them through `/batch` with a progress bar | admin | destination | openItemIds, target | F07 |

### Search, filters, notifications, live

| method path | does | who | input | output | flow |
| --- | --- | --- | --- | --- | --- |
| GET /search | across spaces: our query language split into GitHub issue search plus Project item filters | signed in | `q`, spaces | results | F11 |
| GET, POST, PATCH, DELETE /filters | personal saved filters (D1) | owner | name, query, spaceId | Filter | F11 |
| GET /notifications | inbox, paged | owner | `cursor` | Notification[] | F14 |
| POST /notifications/read | mark some or all read | owner | ids | ok | F14 |
| GET, PUT /me/notification-prefs | notification settings | owner | prefs | prefs | F14 |
| POST, DELETE /push/subscriptions | add or remove a browser for push | owner | subscription | ok | F14 |
| GET /spaces/:sid/live | WebSocket upgrade into the space's `SpaceRoom`; access checked on connect and every 30 minutes | reader | | hint stream | F14 |
| POST /webhooks/github | verify the HMAC signature, dedupe by delivery id, route by repo or Project, send hints, create notifications | GitHub | payload | 202 | F14 |

Route count: 67 (counting each method separately): auth 5, spaces and settings 21, work items 23, sprints 5, search/filters/notifications/live 13.

Webhooks in: GitHub repo webhooks (`issues`, `issue_comment`, `sub_issues`, `issue_dependencies`, `label`, `milestone`, `pull_request`), registered by the Worker when the space creator is a repo admin. Org-owned Projects can add an org webhook (`projects_v2_item`), set up by an org owner from the space settings. Without webhooks a space runs in `poll` mode.
Webhooks out: Web Push to browser push services (VAPID, payload encrypted with Web Crypto; the Node `web-push` package does not run on Workers).
Jobs: one Cron Trigger, daily at 03:00 UTC: delete webhook deliveries older than 7 days, notifications older than 90 days and expired sessions; drop push subscriptions that failed 3 times.

### Live updates and notifications, end to end

1. A change made **in our app** goes through a Worker route. After GitHub confirms it, the Worker sends a hint to the space's `SpaceRoom` (`{t:"items", ids, by, at}`), which forwards it to every open socket. Browsers refetch those items. It also works out recipients (assignees, reporter, watchers, @mentions, minus the actor), writes notifications and sends push, folding repeats on the same item within 60 seconds.
2. A change made **on github.com** reaches us by webhook (instant) when the space has them. Spaces in `poll` mode refetch items every 60 seconds while the tab is visible. GitHub sends no webhooks for Project field changes on personal accounts, so in that case github.com edits appear on the next poll and send no push.
3. Optional pull-request automation (`config.automation`): a PR that says "Fixes #12" moves item 12 to a chosen status when opened and another when merged. Needs repo webhooks.

## Query language (search and custom filters)

One parser in `shared/query/`, used by board custom filters, swimlane queries, card color rules, search and saved filters. It runs in the browser over loaded items; for cross-space search it is split into GitHub issue search plus Project item filters, and the rest is applied after fetching.

- Fields: space, type, status, statusCategory, assignee, reporter, priority, labels, component, sprint, fixVersion, parent (epic), text (title, description, comments), created, updated, due, resolution, flagged, watcher, storyPoints.
- Operators: `=`, `!=`, `IN`, `NOT IN`, `IS EMPTY`, `IS NOT EMPTY`, `~` (contains), `>`, `>=`, `<`, `<=`; `AND`, `OR`, `NOT`, parentheses; `ORDER BY field ASC|DESC`.
- Functions: `currentUser()`, `openSprints()`, `futureSprints()`, `closedSprints()`, `now()`, `startOfDay()`, `startOfWeek()`, relative dates like `-7d`.
- Limited: history searches (`WAS`, `CHANGED`) only work for status, assignee and labels, because GitHub keeps history only for those. Group functions (`membersOf()`) map to GitHub org teams.
- Basic mode: field pickers that build the same query; queries using OR, NOT or comparisons open in query mode.

## The parts that bite

- **Status and sprint lists are replaced whole.** GitHub's `updateProjectV2Field` overwrites the option and iteration lists; leaving out an existing id clears that value on every item. One function in `shared/` builds every update from a fresh read, with tests that fail if an id is dropped.
- **GitHub's built-in Project workflows** set Status to "Done" when an issue closes and change it when an issue reopens. Our app closes the issue first, then sets the status it wants, so a done-category status named anything (e.g. "Released") sticks. Documented in space settings.
- **Worker free-plan limits:** 50 GitHub calls and 10 ms CPU per request. Reads are streamed through without parsing; bulk work is split into 10-operation batches sent one at a time by the browser.
- **GitHub write limits:** 80 content-creating requests a minute and 500 an hour per user. Bulk edit and complete-sprint show progress, slow down on HTTP 403/429 using `retry-after`, and resume from where they stopped. The browser tab must stay open for large bulk jobs. Whether aliased GraphQL mutations count once or per mutation toward the 80 is measured in the slice.
- **Idempotency:** webhooks are deduped by delivery id. Space creation steps check before they create. Item creation carries a `clientRequestId` (kept in a hidden marker in the issue body) so a retried create finds the first one instead of making a duplicate.
- **Races:** two people dragging the same card: last write wins, the loser's board refetches from the hint and flashes "updated by X". Config edits use the `rev` check. Status-list edits re-read the field right before writing.
- **Rank:** `updateProjectV2ItemPosition` is one global order. Board and backlog order are both views of it, as in Jira.
- **Time zones:** sprint and due dates are dates without times (GitHub iterations are start date + days). All timestamps stored as UTC; shown in the browser's time zone.
- **Permissions:** org repos may require org approval of the OAuth app (sign-in shows how to request it). Users without triage access get a read-only board with comments.
- **Search:** boards load the whole space (paged, cached) and filter in the browser, which is instant for a few thousand items. Cross-space search uses GitHub issue search plus Project item filters; query parts neither can do are filtered in the browser after fetching.
- **Rendering:** descriptions and comments use GitHub's own `bodyHTML` (already sanitised by GitHub). Anything we render ourselves goes through DOMPurify. Strict Content Security Policy.
- **Tokens:** AES-256-GCM encrypted in D1; only a hash of the session id is stored. Apps registered after 2027-01-05 get expiring tokens (8 hours, refresh for 6 months), so the session middleware refreshes when needed.
- **Offline:** not supported; a banner shows when the connection drops and the board refetches on reconnect.
- **Attachments:** could-have, via commits to an `attachments` branch, because GitHub has no upload API.
- **Data deletion:** `DELETE /me` removes every D1 row for the user and revokes the GitHub grant. Work data stays in GitHub, where it belongs to the team.
- **The UI:** familiar Jira layout, our own visual identity (see Principles). replica-design builds the tokens and components; replica-brand names it.

## Build order

0. **Setup** (half a day): workspace, `wrangler.jsonc` (assets, D1, Durable Object, cron), D1 migration 0001, CI with typecheck and Vitest. You create a GitHub OAuth app for development (two minutes in GitHub settings) and set its secret with `wrangler secret put`.
1. **Vertical slice** (core loop, plain styling):
   - Screens: S01, S02, S03, S05 (Kanban, no swimlanes), S12 (quick create), S13 (title, description, status, comments).
   - Tables: users, sessions, spaces, space_repos.
   - Routes: auth (5), `GET /spaces`, `GET /repos`, `POST /spaces`, `GET /spaces/:sid`, `GET/POST /spaces/:sid/items`, `GET/PATCH /items/:iid`, `PATCH /items/:iid/fields`, `POST /items/:iid/rank`, `GET/POST /items/:iid/comments`.
   - Proves: sign-in through the Worker, creating a Project with fields and the config block, reading and writing GitHub within the free limits, instant drag.
   - Measures, before going further: the Project README size limit, issue types on a personal account, and how aliased mutations count toward GitHub's write limit.
2. **Must-haves** (47 rows), by area:
   - Boards and settings: S04, S08 (columns, custom statuses with categories, unmapped panel), custom filters, assignee avatar filter, filter menu (type, label, priority, epic, status, component, version, sprint, flagged, due date), text search, card fields.
   - Backlog and sprints: S06, S10, S11, rank, multi-select, inline create.
   - Work items: S12 full form, S13 complete (types, parent/child, priority, labels, assignees, points, blocked-by, copy key/link), S17 basic search.
   - Live updates (`SpaceRoom`, hints, poll mode), webhook route, permission and empty/loading/error states.
   - Tables: webhook_deliveries. Routes: the rest of spaces/settings, sprints, `/batch`, `/live`, `/webhooks/github`, `/search`.
3. **Should-haves** (34 rows): S07, S09, S16, S18, S19, S20, S22, S23, S24, S25; swimlanes, multi-status columns, WIP limits, flags, epic and version panels, query language and saved filters, components, versions, resolutions, history, watchers, notifications and push, PR automation, development panel, keyboard shortcuts, mobile layout, delete. Tables: watches, notifications, notification_prefs, push_subscriptions, saved_filters.
4. **Could-haves** (27 rows): card layout and colors, days in column, transition screens, per-type workflows, global transitions, attachments, clone, transfer, votes and reactions, shared filters, dark mode, Jira CSV import.
5. **Fixes from replica-entrepreneur:** not run yet; optional, mostly useful if this becomes a public product.
