# shared/ changes (for the app worker)

## 2026-12-11, search worker: lastViewed field and workItemHistory()

- New `lastViewed` date field (alias `lastvieweddate`, allowed in ORDER BY) and `workItemHistory()` function
  (`issue IN workItemHistory()`). Both read the signed-in person's own view history: at most one row per person
  and item, refreshed at most once a minute by the item view's presence heartbeat, deleted after 90 days by the
  daily cleanup. Search reads it from D1 only when a query names it (`QueryContext.lastViewed`, `queryNeeds()`
  `views` flag). See `worker/migrations/0018_item_views.sql`.

## 2026-12-09, attachments worker: attachments (additive)

- New `shared/src/attachments.ts` (also exported from the index): `Attachment` schema, limits (`MAX_FILE_BYTES`
  10 MB for images and other files, `MAX_VIDEO_BYTES` 25 MB for video), `safeFileName`, `blockedReason`,
  `sniffBlocked`, `typeForName`, `kindForType`, `toAttachment`, `proxyUrl`, `githubUrl` and
  `rewriteAttachmentUrls` (GitHub attachment URLs in Markdown or rendered HTML to the Worker proxy).
- Files are stored in the item's repo on the orphan branch `boardapp-attachments` (created on the first upload
  with blob, tree, commit and ref; the default branch is never touched), at `items/<issue-number>/<uuid>-<name>`.
- New routes, all backward compatible:
  - `POST /items/:iid/attachments?name=` raw body (Content-Type is the claimed type) or multipart/form-data with
    a `file` field. Writers only (403 otherwise). 413 `too_large`, 415 `unsupported_type` (HTML, SVG, XML,
    scripts, executables by extension, claimed type and content sniffing). Returns `Attachment`
    `{ id, name, size, type, kind, url, githubUrl, markdown }`. `markdown` uses `githubUrl`, so the link also
    works on GitHub for people with repo access; render it in the app through `rewriteAttachmentUrls`.
  - `GET /items/:iid/attachments` returns `{ attachments }` (empty when the branch or folder is missing).
  - `DELETE /items/:iid/attachments/:id` (`id` = stored file name) removes the file in a commit on the branch.
  - `GET /attachments/:owner/:repo/:n/:file` streams the file with the viewer's own token (private repos work):
    Content-Type from the extension, `inline` for images and video, `attachment` otherwise, `nosniff`,
    `private, max-age=300`, Range passed through (206 when GitHub honours it).

## 2026-12-09, work-types worker: hybrid work types

- `GET /spaces/:sid/work-types` `mode` may now be `'hybrid'` (besides `'native'` and `'label'`). Each of the five
  standard types (Epic, Story, Task, Bug, Subtask) is always listed, with `source: 'native'` when the owner has an
  issue type of that name and `source: 'label'` (`type:<name>`) otherwise; extra native types (for example Feature)
  follow with level 0. Clients should read `source` per type rather than `mode`. Backward compatible.
- Items: a `type:` label now wins over the native type, and an item with neither reads as `'Task'` (was `null`).

## 2026-12-09, API worker

- `LiveHint` `sprints` variant: added optional `id` (the sprint that changed). Backward compatible.

## 2026-12-09, feature worker: contract requests

All additive; old clients keep working.

- `LiveHint` gets a `comments` variant `{ t: 'comments', itemId, by, at }`. Sent after `POST /items/:iid/comments`,
  and after `PATCH /comments/:cid` / `DELETE /comments/:cid` when the request names `sid` and `itemId` (new optional
  body fields on PATCH, query params on DELETE). Webhook comment events still send `items` hints.
- New route `GET /spaces/:sid/items/by-number/:n` (`?repo=` repo node id, `owner/name` or bare name; default: the
  space's first repo) returns `ItemDetail`. 404 when the repo or issue is unknown.
- `POST /items/:iid/rank` and `POST /spaces/:sid/items` with `afterItemId` now return the item's real `position`
  when GitHub's reorder payload has it (the first 100 items of the new order); otherwise still `-1`.
- `POST /batch` results now carry `item` for successful ops (read back in one request, best effort; `position` is
  `-1`). Missing when the read-back failed or the batch was rate limited.
- `User.assignable` (optional boolean). `GET /spaces/:sid/members` returns assignable users (`true`) plus people who
  can only be @mentioned (`false`). Assignee pickers should hide `assignable === false`.
- `PUT /spaces/:sid/labels` `create` op: `color` is optional; the server picks a palette colour the space does not
  use yet (stable per name).

## 2026-12-09, feature worker: notifications and push

- `Notification` gets optional `spaceKey` and `number` (for links: `/s/<spaceKey>/item/<number>`; `number` is
  null for sprint events, whose `issueId` is the sprint id and `issueKey` the sprint title). Backward compatible.
- New route `GET /push/vapid-key` returns `{ publicKey }` (base64url, for `pushManager.subscribe`), or `null`
  when the server has no VAPID keys.
- The Worker now writes notifications after mutations and sends Web Push (see `worker/src/notify.ts`). Push
  payload, shown by `app/static/sw.js`: `{ title, body, url, tag }`.

## Behaviour notes on the existing contract (no schema change)

- `Item.position` is the index in the Project's global order in `GET /spaces/:sid/items`. Single-item
  responses (create, PATCH, fields, close) return `position: -1`: keep the position you already have
  (or refetch the list). Rank (and create with `afterItemId`) return it when GitHub reports it (see above).
- `GET /spaces/:sid/items` follows up to 10 pages (1,000 items) per request; if `cursor` is not null, call again
  with it. The cursor is opaque.
- `POST /items/:iid/rank` and batch `rank` ops: `afterItemId` may be an issue node id (`Item.id`) or a Project
  item id (`Item.projectItemId`, starts with `PVTI_`). `null` moves the item to the top.
- `POST /spaces/:sid/sprints/:spid/complete` returns `openItemIds` as issue node ids (`Item.id`), ready for
  `/batch` `field` ops `{ field: 'sprint', value: target }`. With `destination: 'new'` the Worker creates the next
  sprint and returns its id as `target`.
- `PUT /spaces/:sid/statuses`: every existing option left out of `options` must be in `moves` (`{ oldId: keptId }`),
  else 400 `move_required` (with `details.optionId`). Items are moved first, 40 per request; when more remain the
  option is not removed yet and `pendingMoves` > 0: call the same request again.
- `PUT /spaces/:sid/priorities`: existing options left out are deleted (their items lose the value).
- `PATCH /items/:iid/fields` with a done-category status closes the issue, leaving done reopens it.
  `POST /items/:iid/close` also moves the item to the first done-category status if it is not in one.
- `POST /batch` results carry `ok`/`error`, and `item` for successful ops when the read-back worked (see above).
  On a GitHub rate limit the response has `retryAfter` (seconds); failed ops have `error: 'rate_limited'`.
- `GET /items/:iid` `timeline[].from/to` are status option ids when the name still exists, else the name GitHub
  recorded.
- `POST /spaces` returns 200 with `space: null` and a `failed` step when a step fails; retry with the returned
  `spaceId` to resume.
- Webhook hints are sent only for deliveries that name an issue (issues, comments, sub-issues, dependencies,
  project items). Label and milestone events send nothing.

## 2026-12-09, feature worker: query language

- New `shared/src/query/` (exported from `@boardapp/shared`; the Worker imports `@boardapp/shared/query/index`):
  `parseQuery`, `compileQuery` (filter plus ORDER BY comparator), `runQuery`, `complete` (autocomplete),
  `formatQueryError` (two-line caret display), `toGitHubSearch` (pushes the top-level AND parts GitHub search can
  express; `postFilter` says whether the evaluator must run on the results). Fields, operators and functions as in
  architecture.md. Dates and day boundaries are UTC. WAS/CHANGED parse but cannot run over `Item[]` (no history).
- `GET /search`: input with query syntax (operators or keywords) is split into GitHub issue search plus
  post-filtering; plain words are searched as before. A bad query is a 400 `invalid_query` with
  `details: { start, end }`. In cross-space search `statusCategory`, `openSprints()` and friends match nothing
  (the search reply has option names, not the space config).
- The search fragment now also asks for single-select option `name` and iteration `title`.
- App board custom filters (quick filters) use the shared engine instead of the small matcher.

## 2026-12-09, item view worker: Development panel

- New route `GET /items/:iid/development` (75 routes now): `{ pullRequests: [{ id, number, title, url, state: OPEN | MERGED | CLOSED, isDraft, repo, closes }], branches: [{ name, repo, url }] }`.
  Pull requests come from the issue's `closedByPullRequestsReferences` (closing) and its timeline `ConnectedEvent` and
  `CrossReferencedEvent` items (`closes` follows `willCloseTarget`), deduplicated, closing ones first. Branches are
  the issue's `linkedBranches`. One GraphQL call.
