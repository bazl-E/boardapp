# App follow-ups from the server fixes (replica/review.md)

Written by the server fix worker on 2026-12-09. Each entry says exactly what the app (`app/`, plus the mock in `app/src/lib/mock/server.ts`) must do now that the Worker side is done. The shared contract (`shared/src/api.ts`) already has the new fields and routes.

## REV-02: send the cursor back (status delete, sprint complete)

1. `app/src/routes/s/[key]/settings/board/+page.svelte` (the `pendingMoves` loop near line 148): keep the last answer's `cursor` and send it on the next request: `body: { options, moves, cursor: r.cursor ?? undefined }`. Loop while `r.pendingMoves > 0`. Without the cursor a space whose items to move sit beyond item 3,000 never finishes (the Worker no longer deletes the option early, so no data is lost; the dialog just keeps spinning).
2. `app/src/lib/sprint/CompleteSprintDialog.svelte` (line 24): the answer can now carry `cursor` (non-null) with `sprint.state` still `active`. Loop:
   - call complete with `{ destination: dest }`;
   - move `r.openItemIds` to `r.target` with `/batch` as today;
   - while `r.cursor`: call again with `{ destination: r.target ?? 'backlog', cursor: r.cursor }` (never `'new'` again, or a second sprint is created) and move that chunk too.
   - Treat the sprint as closed only when an answer has `cursor: null`.
3. Mock server: `PUT /spaces/:sid/statuses` and `POST .../complete` may keep returning `cursor: null`.

## REV-04: poll for github.com changes while the board is open

Route: `GET /spaces/:sid/changes?since=<ISO time>` returns `{ ids, full, now }` with one GitHub call.

In `app/src/routes/s/[key]/+layout.svelte`:
- When `space.data.syncMode === 'poll'`, every 60 seconds while `document.visibilityState === 'visible'` (whatever the live socket state), call the route with `since` = the previous answer's `now` (first time: the time the item list was fetched).
- `full: true`: invalidate `qk.items(sid)` (full refetch). Otherwise, when `ids` is non-empty, refetch only those items (or the list, until REV-13's `?ids=` route exists). Empty `ids` and `full: false`: nothing to do.
- Also run one poll on `visibilitychange` to visible.
- Mock server: add `'GET /spaces/:sid/changes': () => ({ ids: [], full: false, now: new Date().toISOString() })`.

## REV-01: comment notifications no longer carry the comment text

The summary is now `commented on APP-12` (no excerpt), and "created" is `added APP-13 under an item you watch` (no title). Nothing to change unless a test or the mock asserts the old text (`app/src/lib/mock/notifications.ts` line 43 still shows an excerpt; update it so the mock matches).
