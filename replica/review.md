# Code review: security and GitHub correctness

- Reviewed commit: `9cbd33c` (main), plus the uncommitted working tree at 13:00 to 13:30 IST on 2026-12-09 (another worker was editing `app/`; app files were read as they stood then).
- Scope: `worker/src`, `shared/src`, the app's API client, live updates, batch runner, optimistic helper, HTML rendering and notification links.
- Read-only review. Nothing was run against GitHub, so every GitHub behaviour below is reasoned from the code, the schema fixture and the docs. Items marked "verify" need the `/dev/smoke` run to confirm.
- Not repeated here: BUG-01 to BUG-05 (`replica/bugs.md`) and the known risks in `build-log.md` (no 30-minute access re-check in `SpaceRoom`, `GET /spaces` reading at most 100 rows, item list CPU, the `admin` permission guess, the built-in workflow race after the read-back).

Counts: 4 high, 14 medium, 15 low.

## High

### REV-01 (high): anyone can watch any issue and then receive its comment text
- Status (server fix worker, 2026-12-09): Fixed in `f528d56` (watch route loads the issue with the caller token and requires it in the space; watchers re-checked with their own token, lost access drops the watch; no comment text or child title in summaries).
- Where: `worker/src/handlers/user.ts:36` (`PUT /items/:iid/watch`), `worker/src/notify.ts:150` (watchers added to every event), `worker/src/notify.ts:296` (comment excerpt in the summary).
- Defect: the watch route only checks that `sid` exists in D1; it never checks that the caller can read the issue on GitHub or that the issue belongs to the space, and `notify()` sends to watchers without any access check.
- Failure scenario: a former contributor (or anyone who learns an issue node id, for example from an old browser cache) calls `PUT /api/items/I_kwDO.../watch` with any space id. From then on every comment on that private issue reaches them in the inbox and as a push notification with the first 120 characters of the comment (`commented on APP-12: <excerpt>`), plus status, priority and sprint changes, even after they lose access to the repo. This breaks principle 4 ("nobody sees an item they can't open on GitHub").
- Fix: in the watch route, load the issue with the caller's token (`loadSpace(c, session, sid, [iid])` plus `requireProjectItem`) and refuse with 404 otherwise. Keep notification summaries free of content that the recipient may not be allowed to see (key and event only; the excerpt is fetched with the recipient's own token when they open the inbox), or re-check access per recipient before writing the row. Drop watches whose issue returns 404 for that user.

### REV-02 (high): deleting a status (and completing a sprint) ignores items past the first 1,500
- Status (server fix worker, 2026-12-09): Fixed in `9e288c2` (status delete and sprint completion page through every item with a cursor; the option is deleted and the sprint closed only after a full scan). App follow-up for sending the cursor back: replica/review-app-followups.md.
- Where: `worker/src/handlers/spaces.ts:360` (`scanItems(s, 15)` then `pending = toMove.length - now.length`), `worker/src/handlers/sprints.ts:159` (same scan for `openItemIds`).
- Defect: `scanItems` stops after 15 pages and does not report that it stopped, so `pendingMoves` counts only the scanned items, and the option is then deleted on GitHub.
- Failure scenario: a space with 2,400 items, 300 of them in "In Review". The admin deletes "In Review" with moveTo "In Progress". Only items in the first 1,500 are moved; `pendingMoves` reaches 0; `updateProjectV2Field` drops the option and the remaining items silently lose their status (they show as unmapped and the value is gone on GitHub too). Completing a sprint in the same space leaves open items beyond item 1,500 in the closed sprint.
- Fix: have `scanPages` return whether it was truncated; for statuses, continue from the cursor across requests (return `pendingMoves` with a cursor, or refuse the delete while the scan is incomplete). For sprint completion return a cursor too, or let the browser compute open items from its full item list. Better still, use `ProjectV2.items(query: "status:...")` / `sprint:` filters so only matching items are read.
- App status (app fix worker, 2026-12-09): App part fixed in `0ee433f` (status delete and sprint completion send the cursor back; sprint completion loops with the target, never `new` twice; e2e with a chunking mock).

### REV-03 (high): search mixes every user's repos into one GitHub query
- Status (server fix worker, 2026-12-09): Fixed in `7b302ec` (Projects and repos checked with the caller token; 20 repos per search through a group cursor; a refused group is skipped as partial).
- Where: `worker/src/handlers/live.ts:109` to `125` (`GET /search`).
- Defect: the route reads the first 100 spaces of the whole install (any creator), takes the first 20 repo names across all of them and sends `repo:a repo:b ...` with the caller's token, instead of using only the spaces the caller can open.
- Failure scenario: (a) As soon as two teams use the install, the query names private repos the caller cannot see. GitHub's issue search rejects a query whose `repo:` qualifier names a repo the user cannot access ("The listed users and repositories cannot be searched...", 422 on REST; verify the GraphQL behaviour in the smoke run), so search fails for everyone. (b) Even without that error, a user whose own repos are not among the first 20 repo names of the install gets no results (only a `partial: true` flag).
- Fix: first filter the space rows to those the caller can read (the same `nodes(ids)` check `GET /spaces` does, or the `spaces` the browser passes in `query.spaces`, verified), then build the qualifiers from those spaces' repos only, and split into several searches when there are more than 20.

### REV-04 (high): github.com edits never appear while the board is open
- Status (server fix worker, 2026-12-09): Server part fixed in `9e50cc0` (`GET /spaces/:sid/changes?since=`, one GitHub call). App follow-up: replica/review-app-followups.md.
- Where: `app/src/routes/s/[key]/+layout.svelte:28`.
- Defect: the 60-second refetch only runs when the live socket is `down`, but every space is in `poll` mode (webhook registration is not built), so nothing tells an open board about changes made on github.com.
- Failure scenario: a teammate closes an issue, edits a title or changes Status on github.com. Everyone with the board open keeps seeing the old state indefinitely (live hints only come from writes made through our Worker) and may drag the stale card, overwriting the newer value.
- Fix: poll every 60 seconds while the tab is visible when `space.data.syncMode === 'poll'`, regardless of socket state (as architecture.md "Live updates" step 2 says), and also refetch on `visibilitychange` to visible.
- App status (app fix worker, 2026-12-09): App part fixed in `091bb40` (`GET /spaces/:sid/changes` every 30 s while the tab is visible, whatever the socket state, and once on `visibilitychange`; `full` refetches the list, ids refetch only those items; falls back to a full refetch every 60 s if the route fails).

## Medium

### REV-05 (medium): parallel requests race on the single-use refresh token
- Status (server fix worker, 2026-12-09): Fixed in `7ca2a55` (a refused refresh re-reads the session row for about 2.5 s and uses the winner's token; only the holder of the stored token writes).
- Where: `worker/src/session.ts:104` to `116`.
- Defect: every request that sees an expiring token calls GitHub's refresh endpoint with the same refresh token; GitHub refresh tokens are single use, so all but the first fail and `loadSession` returns null.
- Failure scenario: after a lunch break (token older than 8 hours, which applies to OAuth apps registered from 2027-01-05) the board loads and fires `/spaces`, `/spaces/:sid`, `/items` and `/filters` at once. One request refreshes; the others get `bad_refresh_token` and answer 401. Those queries are not retried (Root's retry skips 401), so the board shows error states; if the `/me` re-check lands before the winner's D1 update, the user is sent to sign in.
- Fix: serialise refresh per session (for example a conditional update `where id = ? and token_expires_at = <old value>` claiming the refresh, and losers re-read the row after a short wait), or treat a failed refresh as "re-read the session row once" before giving up.

### REV-06 (medium): open redirect after sign-in through a tab or newline in `next`
- Status (server fix worker, 2026-12-09): Fixed in `c65c889` (Worker `safeNext` refuses control characters and backslashes and keeps the resolved URL on our origin). App follow-up for the sign-in page check: replica/review-app-followups.md.
- Where: `worker/src/handlers/auth.ts:28` (`safeNext`), used at line 45 and 103; the same check in `app/src/routes/+page.svelte:10`.
- Defect: `safeNext` accepts `/\t/evil.example` (or `\n`), and browsers strip ASCII tab and newline when parsing the `Location` header, turning it into `//evil.example`.
- Failure scenario: a phishing link `https://app/api/auth/login?next=%2F%09%2Fevil.example%2Flogin` goes through the real GitHub consent screen, then the callback answers `302 Location: /\t/evil.example/login` and the browser lands on the attacker's look-alike page right after a genuine sign-in.
- Fix: parse with `new URL(next, origin)` and accept only when the resulting `origin` equals ours, then redirect to `pathname + search + hash` of that URL; reject any control characters and backslashes.
- App status (app fix worker, 2026-12-09): App part fixed in `ec63724` (sign-in page uses the same `safeNext` rule as the Worker).

### REV-07 (medium): config writes lose concurrent changes
- Status (server fix worker, 2026-12-09): Fixed in `3496b39` (README re-read right before the write, rev checked against it, read back after; one re-apply on a same-rev clash, then 409).
- Where: `worker/src/handlers/spaces.ts:303` (`updateConfig`), `worker/src/space.ts:341` (`writeConfig`).
- Defect: most callers (sprint start, complete, create, edit, delete; components; repos; statuses) call `updateConfig` without `expectedRev`, and nobody re-reads the README right before writing or reads it back afterwards, so the last writer silently replaces the whole block.
- Failure scenario: admin A completes a sprint (the request spends seconds scanning 15 item pages between its read and its write) while admin B saves board columns. B's write lands first; A's write is built from the config A read earlier, so B's columns vanish. Or the reverse: B's PATCH (rev-checked against its own read, which passes) overwrites A's write and the sprint flips back to `active`.
- Fix: in `updateConfig`, re-read only the README immediately before writing, apply `change` to that fresh copy, and after writing read it back and compare `rev`; on a mismatch retry the change once or return 409. That is what architecture.md describes ("read back to confirm").

### REV-08 (medium): `PUT /priorities` deletes options the browser did not know about
- Status (server fix worker, 2026-12-09): Fixed in `a0bd860` (`deletes` must name removed ids; unknown current options answer 409 with the fresh list). App follow-up: replica/review-app-followups.md.
- Where: `worker/src/handlers/spaces.ts:404` to `417`.
- Defect: every current option missing from the request is passed as an explicit delete, so the `dropped_id` guard never fires and there is no `rev` or staleness check.
- Failure scenario: a teammate adds priority "Blocker" on github.com and sets it on 40 items. An admin whose settings page was loaded earlier renames "Low"; the request omits "Blocker", which is deleted, and the 40 items lose their priority on GitHub.
- Fix: require deletes to be named explicitly in the body (like statuses' `moves`), and answer 409 with the fresh list when the request does not mention an existing option.
- App status (app fix worker, 2026-12-09): App part: mock applies the same `deletes` rule in `0ee433f` (no app screen calls the route yet).

### REV-09 (medium): resuming `POST /spaces` with any `spaceId` rewrites that space's statuses
- Status (server fix worker, 2026-12-09): Fixed in `a0bd860` (resume only by the creator; Status options are not replaced once the config block exists).
- Where: `worker/src/handlers/spaces.ts:196` (resume branch), `105` to `116` (status step with `replaceStatus: true`).
- Defect: the resume path does not check that the space was created by the caller or that it is still half-finished, and the status step replaces the Status options with the five defaults, deleting every other option explicitly.
- Failure scenario: a writer on a running space (or a buggy client retry with an old `spaceId`) posts `POST /spaces` with that `spaceId`. Custom statuses such as "Released" are deleted on GitHub, every item in them loses its Status, and the body's `repoIds` are linked and added to `space_repos`.
- Fix: allow resume only when `spaces.created_by = session.user.id` and the config block does not exist yet; skip the status replacement when the field already has a config block or when options outside the default set are in use.

### REV-10 (medium): `GET /work-types` creates labels, and fails for read-only users
- Status (server fix worker, 2026-12-09): Fixed in `a0bd860` (GET work-types makes no GitHub writes; GitHub creates a missing `type:` label when an issue first gets it by name).
- Where: `worker/src/handlers/spaces.ts:529` to `541`.
- Defect: a GET route writes to GitHub (creates `type:*` labels in every linked repo), so a reader's POST gets 403, which is not swallowed, and the whole GET fails; with many repos it also costs up to 6 GitHub calls per repo.
- Failure scenario: a read-only member opens a label-mode space; `GET /spaces/:sid/work-types` returns 403 and the create dialog and type icons have no work types. A space with 9 linked repos and no labels yet needs 1 + 9 x 6 = 55 calls, over the 50-subrequest limit, so the request dies half way.
- Fix: make the GET read-only (list labels, derive types) and create the `type:*` labels once during space creation or from an admin action; ignore 403 on any remaining best-effort writes.

### REV-11 (medium): no Content Security Policy or framing protection
- Status (server fix worker, 2026-12-09): Fixed in `c65c889` for everything the Worker serves (CSP with inline script hashes for pages, `frame-ancestors 'none'`, X-Frame-Options, Referrer-Policy no-referrer, nosniff, Permissions-Policy, COOP, HSTS on https). App follow-up for the assets layer (`_headers`, `kit.csp`): replica/review-app-followups.md.
- Where: `wrangler.jsonc` (assets served as-is), `app/svelte.config.js` (no `kit.csp`), no `app/static/_headers`, no header middleware in `worker/src/index.ts`.
- Defect: architecture.md promises a strict CSP, but neither the SPA nor `/api` responses send `Content-Security-Policy`, `frame-ancestors`/`X-Frame-Options`, `X-Content-Type-Options` or `Referrer-Policy`.
- Failure scenario: another site frames the board and tricks a signed-in user into clicks (clickjacking: "Delete", "Close as won't do", bulk moves). Any future gap in sanitising (see REV-21) has no CSP backstop, and private-image URLs inside `bodyHTML` (signed `private-user-images` links) leak through the `Referer` header.
- Fix: add `app/static/_headers` (or set headers in the Worker for both assets and API) with `Content-Security-Policy: default-src 'self'; img-src 'self' https://*.githubusercontent.com https://github.com data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`; or use SvelteKit's `kit.csp` with hashes for the inline bootstrap script.
- App status (app fix worker, 2026-12-09): App part fixed in `ec63724` (`app/static/_headers` plus a hashed CSP meta through SvelteKit `kit.csp`, same list as `appCsp()`).

### REV-12 (medium): notifications overrun the per-request limits and drop recipients
- Status (server fix worker, 2026-12-09): Fixed in `90b8d44` (fixed D1 statement count per event: one read of recent rows, one batch of writes; pushes capped at 20 per event with one read and one batch). `sprint_started` still scans 10 item pages in `waitUntil` (10 + 20 pushes + route calls stay under 50).
- Where: `worker/src/notify.ts:169` to `199` and `204` to `230`, `worker/src/handlers/sprints.ts:128`.
- Defect: `notify()` runs 1 or 2 D1 queries per recipient plus one push `fetch` and one D1 update per subscription, all inside the same invocation (`waitUntil`) as the route's own GitHub calls, and `sprint_started` additionally scans 10 item pages.
- Failure scenario: starting a sprint with 15 assignees, each with 2 browsers: 4 route calls + 10 scan pages + 30 push fetches is past the 50-subrequest limit, and 3 + 15 x 2 + 30 D1 statements passes the free plan's D1 query budget per invocation (50 on Workers Free; verify against the current limits page). The exception is swallowed by `notifyLater`, so the last recipients get neither an inbox row nor a push and nobody notices.
- Fix: batch the D1 work (one `select` for recent rows of all recipients, one `DB.batch` of inserts and updates), cap pushes per invocation and hand the rest to a Queue or to the Durable Object (its own invocation and budget), and pass the browser-side people list for sprint events instead of scanning.

### REV-13 (medium): every live hint makes every open browser reload the whole space
- Status (server fix worker, 2026-12-09): Server part fixed in `6bdbc3e` (`GET /spaces/:sid/items?ids=`, one GitHub call). App follow-up: replica/review-app-followups.md.
- Where: `app/src/routes/s/[key]/+layout.svelte:65`.
- Defect: an `items` hint invalidates `qk.items(sid)`, so each open board runs `fetchAllItems` (all pages; each page is one Worker request with 11 GitHub calls) instead of refetching the hinted ids.
- Failure scenario: 10 people have a 3,000-item board open and one person drags 20 cards in a minute: 20 hints x 10 browsers x 3 pages = 600 Worker requests and about 6,600 GitHub calls in that minute. That eats the 100,000/day Worker budget (architecture assumes about 650 calls per user per day) and each user's GraphQL points, and boards flicker as full lists replace optimistic state.
- Fix: fetch only the hinted items (a `GET /spaces/:sid/items?ids=` route using `IssuesByIds`, which `/batch` already has) and merge them with `replaceItem`; keep full refetches for `sprints`/`config` hints and the poll.
- App status (app fix worker, 2026-12-09): App part fixed in `091bb40` and `f973159` (an `items` hint reads only the hinted ids with one `GET /spaces/:sid/items?ids=` and merges them; ids missing from the answer are removed; full refetch only for new ids, more than 100 ids or a failed read).

### REV-14 (medium): a rate-limited `/batch` request aborts the whole bulk job
- Status (server fix worker, 2026-12-09): App follow-up (app only): replica/review-app-followups.md.
- Where: `app/src/lib/batch.ts:42`.
- Defect: `runBatch` only handles `retryAfter` inside a 200 response; when `/batch` itself fails (for example the first GitHub read in `loadSpace` gets a secondary rate limit, which the Worker returns as HTTP 429 with `retryAfter`), the `await api(...)` throws and the loop exits.
- Failure scenario: completing a sprint with 120 open items: after about 80 the 429 arrives on `loadSpace`; `runBatch` rejects, the remaining 40 items stay in the closed sprint, and the progress bar stops with no resume.
- Fix: catch `ApiRequestError` with status 429 (and 502), wait `retryAfter` (or back off), put the chunk back at the front of the queue and continue; give up only after `maxTries`.
- App status (app fix worker, 2026-12-09): Fixed in `f565179` (a 429/502/503 on `/batch` puts the chunk back at the front, waits `retryAfter` or 2, 4, 8 s, shows the pause in the progress bar, gives up after 5 failed requests in a row).

### REV-15 (medium): a failed optimistic update rolls back other changes too
- Status (server fix worker, 2026-12-09): App follow-up (app only): replica/review-app-followups.md.
- Where: `app/src/lib/optimistic.ts:20` to `28`.
- Defect: rollback restores the full list snapshot taken before the request, not just the changed item.
- Failure scenario: the user drags card A (request 1) and then card B (request 2, succeeds). Request 1 fails and restores the list from before both drags, so card B jumps back although GitHub has it in the new column; a refetch from a live hint that landed in between is also thrown away. The board stays wrong until the next hint or reload.
- Fix: roll back only the fields of the item that failed (keep its old copy and patch it into the current cache), or invalidate the list after a failure instead of restoring a snapshot.
- App status (app fix worker, 2026-12-09): Fixed in `cfa9207` (`optimisticItem`: a failure puts back only the fields that change touched, and only where the cache still holds the optimistic value).

### REV-16 (medium): `fieldValues(first: 20)` can hide our fields
- Status (server fix worker, 2026-12-09): Fixed in `9e288c2` (`fieldValues(first: 50)` in item, scan and search reads).
- Where: `worker/src/gql-docs.ts:43` (`ValuesF`), used by the item list, scans and single-item reads.
- Defect: GitHub returns values for built-in fields too (Title, Assignees, Labels, Repository, Milestone, Linked pull requests, Reviewers, Parent issue, Sub-issues progress), so with a few extra team fields an item can have more than 20 values and the ones after 20 are cut off.
- Failure scenario: a space where the team added 8 custom fields of its own: a fully filled item has more than 20 values, our Story points or Due date (created last) are missing, the card shows no points and sprint totals are wrong; if Status is past the cut, the item looks unmapped and the status-delete scan (REV-02) does not move it before deleting the option.
- Fix: use `fieldValueByName`/aliased `fieldValueByName(name: ...)` for our five fields, or raise to `first: 50` (Projects allow 50 fields).

### REV-17 (medium): notification links open the wrong item in multi-repo spaces
- Status (server fix worker, 2026-12-09): Server part fixed in `1726de8` (`route` on notifications, push URLs keep the repo segment, by-number uses `defaultRepo`). App follow-up for `link.ts`: replica/review-app-followups.md.
- Where: `app/src/lib/notifications/link.ts:10` to `11`, `worker/src/notify.ts:138` to `141` (push URL).
- Defect: links are built as `/s/KEY/item/<number>` from the trailing digits of `APP-web-123`, dropping the repo segment, and the item page then resolves the number against the first linked repo.
- Failure scenario: a space with repos `web` and `api`; a comment on `APP-api-7` notifies Riya, whose click (inbox or push) opens `APP-web-7`, a different issue.
- Fix: store the route segment (`api-7`) or the repo name with the notification and build the link with `itemRouteSegment`; in `GET /items/by-number` use `config.defaultRepo` rather than `repos[0]` when no repo is given.
- App status (app fix worker, 2026-12-09): App part fixed in `0943c2d` and `f973159` (links use the notification `route`, else keep the repo segment of the key; the item page matches repo and number, bare numbers use the default repo).

### REV-18 (medium): a failed status write after a close leaves the issue closed
- Status (server fix worker, 2026-12-09): Fixed in `26f4e9e` (close or reopen plus the field write in one aliased mutation; on failure the state is read and put back).
- Where: `worker/src/handlers/items.ts:58` to `70` (`writeField`), also the rank route at `items.ts:321`.
- Defect: the close (or reopen) and the field write are two separate GitHub calls with no compensation when the second one fails.
- Failure scenario: dragging a card to "Done" closes the issue, then the `SetField` call hits a secondary rate limit; the browser rolls the card back to "In Progress" while the issue on GitHub is closed (and GitHub's own workflow may set Status to its "Done"). The board now shows a closed issue in a to-do column.
- Fix: send close and status write in one aliased mutation (as the batch route does), and on a failure after a successful close, reopen (or report the actual state back so the UI does not roll back to a state that no longer exists).

## Low

### REV-19 (low): anyone signed in can push hints into any space's room
- Status (server fix worker, 2026-12-09): Fixed in `fe7fe6d` (link, comment and delete routes hint only ids GitHub shows as items of that space).
- Where: `worker/src/handlers/items.ts:333` (`simpleMutation`), `items.ts:451` to `468` (comment hints from body/query `sid` and `itemId`), `worker/src/handlers/extras.ts:203` (delete).
- Defect: these routes send hints to the client-supplied `sid` with client-supplied ids without checking that the item belongs to that space.
- Failure scenario: a script loops `PATCH /comments/<own comment>` with `sid` of someone else's space and random `itemId`s: every open board there refetches continuously and flashes "Updated by <login>" (load and annoyance only; no data leaks, ids only).
- Fix: only send hints for ids that were loaded through `loadSpace` with `requireProjectItem` for that `sid`.

### REV-20 (low): WebSocket upgrade does not check `Origin`
- Status (server fix worker, 2026-12-09): Fixed in `c65c889` (WebSocket upgrade requires Origin equal to the request origin or APP_URL).
- Where: `worker/src/handlers/live.ts:15` to `22`.
- Defect: the upgrade is a GET, so the `X-Boardapp` check does not apply and nothing else verifies `Origin`.
- Failure scenario: today SameSite=Lax keeps the cookie off cross-site WebSocket handshakes in current browsers, so the exposure is small (ids and logins only), but a browser or proxy that sends the cookie would let another site subscribe to a victim's spaces.
- Fix: reject the upgrade unless `Origin` equals the app's origin (`APP_URL` or the request origin).

### REV-21 (low): Markdown preview puts an unsanitised error message into `{@html}`
- Status (server fix worker, 2026-12-09): App follow-up (app only): replica/review-app-followups.md.
- Where: `app/src/lib/item/MarkdownEditor.svelte:31` and `82`.
- Defect: `html = \`<p>Preview failed: ${message}</p>\`` is rendered with `{@html}` without escaping; `message` comes from the server or from GitHub's error text.
- Failure scenario: an error message containing markup (for example a proxy error page or a future error that echoes input) is executed as HTML in the app's origin.
- Fix: render the error as text in a separate branch instead of building HTML.
- App status (app fix worker, 2026-12-09): Fixed in `e93a3f1` (preview error rendered as text in its own branch; a Vitest audit checks every `{@html}` in the app goes through `sanitize()`).

### REV-22 (low): push subscription upsert takes over an existing endpoint
- Status (server fix worker, 2026-12-09): Fixed in `ef3cc63` (endpoint never moves to another account, 409; only browser push service hosts accepted).
- Where: `worker/src/handlers/user.ts:186` to `195`.
- Defect: `on conflict (endpoint) do update set user_id = excluded.user_id`, and the endpoint is any URL (`z.string().url()`).
- Failure scenario: someone who learns another user's endpoint URL re-registers it under their own account with their own keys, so the victim's notifications stop arriving. Arbitrary endpoint URLs also let a user make the Worker POST to any host.
- Fix: on conflict only update when `user_id` matches (otherwise 409), and accept only known push service hosts (fcm.googleapis.com, updates.push.services.mozilla.com, *.notify.windows.com, web.push.apple.com).
- App status (app fix worker, 2026-12-09): App part fixed in `0ee433f` (400/409 from push subscribe shows "Push could not be turned on for this browser").

### REV-23 (low): space keys are not unique
- Status (server fix worker, 2026-12-09): Fixed in `ef3cc63` (case-insensitive key check on create, adopt and key change, 409). Not added as a unique index: existing installs may already hold duplicates, and the migration would fail on them.
- Where: `worker/src/handlers/spaces.ts:212` and `320`, `replica/schema.sql` (`spaces.key` has no unique constraint), `app/src/routes/s/[key]/+layout.svelte:20`.
- Defect: create, adopt and key changes do not check for an existing key, and the app finds the space by key.
- Failure scenario: two teams on one install both create key `APP`; anyone who can read both only ever opens the first one, and links `/s/APP/...` are ambiguous.
- Fix: unique index on `upper(key)` with a 409, or route by space id.
- App status (app fix worker, 2026-12-09): App part fixed in `0ee433f` (create-space shows "That key is already used by another space"; mock matches).

### REV-24 (low): `POST /spaces` has no cap on `repoIds`
- Status (server fix worker, 2026-12-09): Fixed in `a0bd860` (`repoIds` max 10 in the shared schema).
- Where: `shared/src/api.ts:112`, `worker/src/handlers/spaces.ts:224`.
- Defect: one `linkProjectV2ToRepository` call per repo, and `ProjectF` reads only `repositories(first: 20)`.
- Failure scenario: creating a space with 40 repos needs about 50 GitHub calls and fails part way; a resume re-links repos beyond the first 20 because they are not in the read.
- Fix: `max(10)` (the same `MAX_REPOS` the other routes use) in the schema.
- App status (app fix worker, 2026-12-09): App part fixed in `0ee433f` (create-space stops at 10 repos with a note; mock refuses more than 10).

### REV-25 (low): batch label and assignee ops can exceed 50 subrequests
- Status (server fix worker, 2026-12-09): Fixed in `fe7fe6d` (30-call REST budget per /batch; ops past it answer `rate_limited` with `retryAfter: 1`; add and remove lists max 10).
- Where: `worker/src/handlers/items.ts:513` to `518`; `shared/src/api.ts:61` to `62` (`add`/`remove` arrays unbounded).
- Defect: each removed label is its own DELETE call.
- Failure scenario: a bulk "remove 6 labels" over 10 items is 60 DELETEs plus the reads; calls after the 50th throw and are reported as failed (not `rate_limited`), so the app does not retry them.
- Fix: cap `remove` and `add` (for example 10) and count calls per batch, returning the rest as `rate_limited`-style "retry" results.

### REV-26 (low): a retried create with a parent fails after a lost response
- Status (server fix worker, 2026-12-09): Fixed in `fe7fe6d` (a create found by its marker runs the follow-up mutation with partial errors allowed).
- Where: `worker/src/handlers/items.ts:155` to `166`.
- Defect: when the retry finds the first issue by its marker, it replays `addSubIssue` in the same mutation without `allowPartial`, and GitHub refuses adding a sub-issue that is already attached.
- Failure scenario: the network drops the response of a successful "Add sub-task"; the client retries with the same `clientRequestId`, gets an error, and the user believes the sub-task was not created (it was).
- Fix: when the marker matched, skip steps that already happened (check `parent` on the found issue) or run the mutation with `allowPartial` and ignore "already a sub-issue".

### REV-27 (low): changing the type in label mode drops labels beyond 30
- Status (server fix worker, 2026-12-09): Fixed in `fe7fe6d` (label-mode type change without a label list adds and removes only `type:` labels).
- Where: `worker/src/handlers/items.ts:288`, `worker/src/gql-docs.ts:34` (`labels(first: 30)`).
- Defect: the new label set is rebuilt from the first 30 labels and PATCHed as the full list.
- Failure scenario: an issue with 35 labels changes type; 5 labels are removed on GitHub.
- Fix: add and remove only the `type:` labels through the labels endpoints instead of replacing the set.

### REV-28 (low): `PUT /labels` create fallback doubles the calls and recolours existing labels
- Status (server fix worker, 2026-12-09): Fixed in `ef3cc63` (creates count two calls in the guard; an existing label is left alone on 422).
- Where: `worker/src/handlers/spaces.ts:461` to `477`.
- Defect: the 40-call guard counts one call per op and repo, but a 422 on create is followed by a PATCH that also overwrites the existing label's colour and description.
- Failure scenario: creating 8 labels in a 5-repo space where most exist already: up to 80 calls (over the limit), and teams' existing label colours change.
- Fix: count two calls per create in the guard, and on 422 leave the existing label alone.

### REV-29 (low): a webhook delivery is marked done before it is processed
- Status (server fix worker, 2026-12-09): Fixed in `ef3cc63` (delivery row written after routing; duplicates still answered from the row).
- Where: `worker/src/handlers/live.ts:51` to `52`.
- Defect: the delivery id is inserted first; if parsing or routing then fails (D1 error, bad JSON), GitHub's redelivery is ignored as a duplicate.
- Failure scenario: a D1 hiccup during routing loses the hint for that change for good.
- Fix: insert the delivery row after routing succeeds (or delete it in a catch).

### REV-30 (low): the config block has no size guard
- Status (server fix worker, 2026-12-09): Fixed in `72053d5` (metadata kept for the newest 20 closed sprints; README over 60,000 characters refused with 413 `config_too_large`). The real GitHub limit still needs measuring in the smoke run.
- Where: `shared/src/config.ts:66`, `worker/src/handlers/sprints.ts:170` (sprints are never removed from `config.sprints`).
- Defect: the README limit is still unmeasured and the config grows with every sprint, status and filter.
- Failure scenario: after a year of two-week sprints and many quick filters, a config write exceeds GitHub's README limit and every settings change, sprint start and completion fails with a GitHub error.
- Fix: measure the limit in the smoke run, check the encoded size before writing (clear 413-style error), and prune metadata for closed sprints older than N.

### REV-31 (low): `GET /repos` only sees the first 100 repos
- Status (server fix worker, 2026-12-09): Fixed in `ef3cc63` (up to 5 pages of `/user/repos` when `q` or `owner` is given).
- Where: `worker/src/handlers/spaces.ts:585`.
- Defect: one page of `/user/repos`, and the `q` search is applied after it.
- Failure scenario: a user in a large org searches for an older repo while creating a space and it is not offered.
- Fix: page through (with a cap) or use GitHub search (`search/repositories?q=<q> user:<owner>`) when `q` is given.

### REV-32 (low): moving items off a deleted status skips the done rule
- Status (server fix worker, 2026-12-09): Fixed in `0ffc9a9` (each moved item gets its close or reopen in the same aliased mutation).
- Where: `worker/src/handlers/spaces.ts:363` to `370`.
- Defect: the move writes the new status directly, without closing or reopening.
- Failure scenario: deleting "Ready for release" with moveTo "Done" leaves those issues open in a done column (and the reverse leaves closed issues in to-do columns).
- Fix: apply `stateChangeFor` per item and add the close or reopen to the same aliased mutation.

### REV-33 (low): sign-in cancel shows a JSON error page
- Status (server fix worker, 2026-12-09): Fixed in `c65c889` (callback redirects to `/?error=<code>`; `code` and `state` optional). App follow-up for showing the message: replica/review-app-followups.md.
- Where: `worker/src/handlers/auth.ts:65`, `shared/src/api.ts:99` (`code` and `state` required).
- Defect: when the user clicks Cancel on GitHub, the callback gets `error=access_denied` without `code`, and zod answers `400 Invalid query` as raw JSON.
- Failure scenario: a user who declines consent lands on a JSON error page instead of the sign-in screen with a message.
- Fix: make `code` optional, and redirect to `/?error=<error>` when `error` is present.
- App status (app fix worker, 2026-12-09): App part fixed in `ec63724` (sign-in page shows the cancelled or failed message from `?error=`, as text).

## Checked and fine

- Session cookie `__Host-session`: HttpOnly, Secure, SameSite=Lax, path `/`, 30-day sliding expiry; only the SHA-256 of the cookie secret is stored; `last_seen_at` and expiry are written at most hourly through `waitUntil`.
- OAuth: state and PKCE verifier (48 random bytes, S256) live in an AES-GCM encrypted 10-minute cookie, so they cannot be forged; state compared in constant time; the code is exchanged in the Worker with the client secret; the cookie is cleared on callback.
- Tokens: AES-256-GCM with a random 12-byte IV, key length checked, decrypt failure means signed out; the GitHub token is never returned to the browser (`/me` returns user, scopes and orgs only).
- Logout revokes the session row; `DELETE /me` revokes the OAuth grant with the app's Basic credentials (`DELETE /applications/{client_id}/grant` with `access_token`), deletes the user (cascading sessions, watches, filters, notifications, prefs, push subscriptions) and clears the cookie.
- CSRF: the route registry requires `X-Boardapp: 1` on every non-GET route, including logout and `DELETE /me`; only the webhook is exempt. (The only state-changing GET is REV-10.)
- Every GitHub call in the routes uses the caller's own token through `gh(session)`; the app's credentials are used only for the token exchange, refresh and grant revoke.
- User-owned D1 rows: every read and write of filters, notifications, read marks, prefs, watch delete and push delete filters by `session.user.id`.
- SQL: every D1 statement uses bound parameters; the `IN (...)` lists in `notify.ts` are generated `?n` placeholders with bound values; `json_each(?2)` is bound.
- Webhooks: HMAC-SHA256 over the raw body, compared in constant time, before any parsing; dedupe by delivery id primary key; the payload only selects which rooms get id-only hints.
- `SpaceRoom` connect: the Worker checks Project read access with the caller's token before upgrading; hints carry ids, a login and a time, never titles.
- XSS: the only `{@html}` uses are `bodyHTML`, comment `bodyHTML` and the Markdown preview, all through DOMPurify (HTML profile, no `style`, `form`, `input`); label names and user names are rendered as text.
- GraphQL injection: the `MutationBuilder` passes every user value as a variable; aliases are generated; field ids come from the config.
- Option and iteration lists: `buildSelectOptions` and `buildIterations` refuse to drop an id unless named in `deletes`; the schema fixture confirms `ProjectV2SingleSelectFieldOptionInput.id` and `ProjectV2Iteration.id` exist, so ids are preserved; completed iterations are kept. (The paths that do drop ids on purpose are REV-08 and REV-09.)
- Done rule: close first, then set status, then read back and re-assert once; leaving done reopens first; `/batch` does the same with a follow-up reset mutation.
- `/batch`: max 10 ops, errors mapped back by alias, HTTP 403 secondary limits and 429 become `rate_limited` with `retryAfter` from `retry-after` or `x-ratelimit-reset`, remaining REST ops marked `rate_limited` once one is limited.
- Pagination: items (100 per page, cursor with position offset), comments (50 per page with cursor), notifications (keyset on `created_at|id`).
- Config codec: `--` escaped as `-` so the HTML comment cannot close early; the replacement uses a function so `$` in JSON is safe; zod validates on read and write; the `PATCH /config` patch cannot set `v` or `rev`.
- `clientRequestId` is validated as a UUID, so the hidden marker cannot break out of its HTML comment; the marker is stripped from the body shown in the app and kept on edits.
- Item keys with several repos: `itemKey` switches to `KEY-repo-N` and `parseKey`/`resolveKey` accept both forms (links from notifications are REV-17).
