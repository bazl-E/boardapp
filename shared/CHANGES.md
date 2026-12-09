# shared/ changes (for the app worker)

## 2026-12-09, API worker

- `LiveHint` `sprints` variant: added optional `id` (the sprint that changed). Backward compatible.

## Behaviour notes on the existing contract (no schema change)

- `Item.position` is the index in the Project's global order only in `GET /spaces/:sid/items`. Single-item
  responses (create, PATCH, fields, rank, close) return `position: -1`: keep the position you already have
  (or refetch the list).
- `GET /spaces/:sid/items` follows up to 20 pages (2,000 items) per request; if `cursor` is not null, call again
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
- `POST /batch` results carry `ok`/`error` only (no `item`): refetch changed items (the hint also tells you).
  On a GitHub rate limit the response has `retryAfter` (seconds); failed ops have `error: 'rate_limited'`.
- `GET /items/:iid` `timeline[].from/to` are status option ids when the name still exists, else the name GitHub
  recorded.
- `POST /spaces` returns 200 with `space: null` and a `failed` step when a step fails; retry with the returned
  `spaceId` to resume.
- Webhook hints are sent only for deliveries that name an issue (issues, comments, sub-issues, dependencies,
  project items). Label and milestone events send nothing.
