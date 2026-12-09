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

## REV-06: same `next` check on the sign-in page

`app/src/routes/+page.svelte` line 10 has the same prefix check the Worker had. Replace it with the Worker's rule (`worker/src/handlers/auth.ts`, `safeNext`): refuse any value with a control character (`\u0000` to `\u001f`, `\u007f`) or a backslash, resolve it with `new URL(next, location.origin)`, accept only when the result's `origin` equals `location.origin` and `next` does not start with `//`, and then use `pathname + search + hash`.

## REV-33: show the reason when sign-in was cancelled

The callback now redirects to `/?error=<code>` (for example `access_denied`) instead of answering JSON. On the sign-in page, read `error` from the URL and show "Sign-in was cancelled on GitHub. Try again when you are ready." for `access_denied` and "Sign-in did not finish. Try again." otherwise, as text (not `{@html}`).

## REV-11: the same headers for the app's pages (assets layer)

The Worker now sets the headers on everything it serves, but the SPA's files come from the assets layer, which does not run the Worker (`run_worker_first` is only `/api/*`). Add `app/static/_headers` (copied into `app/build`):

```
/*
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Cross-Origin-Opener-Policy: same-origin
  Content-Security-Policy: frame-ancestors 'none'; object-src 'none'; base-uri 'none'
```

and set the full script policy through SvelteKit so the inline bootstrap script gets a hash (`app/svelte.config.js`):

```js
kit: {
  csp: {
    mode: 'hash',
    directives: {
      'default-src': ['self'],
      'script-src': ['self'],
      'style-src': ['self', 'unsafe-inline'],
      'img-src': ['self', 'data:', 'blob:', 'https://avatars.githubusercontent.com', 'https://private-user-images.githubusercontent.com', 'https://user-images.githubusercontent.com', 'https://*.githubusercontent.com', 'https://github.com'],
      'font-src': ['self'],
      'connect-src': ['self'],
      'worker-src': ['self'],
      'object-src': ['none'],
      'base-uri': ['none'],
      'form-action': ['self', 'https://github.com']
    }
  }
}
```

(`frame-ancestors` is ignored in a meta tag, which is why it stays in `_headers`.) This is the same list as `worker/src/headers.ts` `appCsp()`; keep the two in step. Check in the browser that the service worker (`sw.js`) still registers and avatars and pasted images still load.

## REV-20: nothing to do

The live socket now needs `Origin` to be the app's origin; browsers send it on their own.

## REV-08: priorities are deleted only when named

`PUT /spaces/:sid/priorities` now takes `deletes: string[]` (ids the user removed). A current option that is neither in `options` nor in `deletes` answers 409 `conflict` with `details.priorities` (the list on GitHub now). No app screen calls this route yet; when one does, send `deletes` and on 409 reload the list and show "Priorities changed on GitHub; review and save again". The mock server (`app/src/lib/mock/server.ts` line 345) should apply the same rule.

## REV-24: at most 10 repos when creating a space

`POST /spaces` refuses more than 10 `repoIds` (400). The create dialog should stop selection at 10 with a short note ("Up to 10 repositories; add more later in settings").

## REV-17: notification links in multi-repo spaces

`GET /notifications` items now carry `route` (`7`, or `api-7` in a multi-repo space), and push URLs already use it. In `app/src/lib/notifications/link.ts` (lines 10 to 11) build the link as `/s/${spaceKey}/item/${route ?? number}` instead of taking the trailing digits of `issueKey`. `GET /spaces/:sid/items/by-number/:n` without `repo` now resolves against the space's `defaultRepo`.
