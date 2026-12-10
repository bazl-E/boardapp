# Wave 5: final polish

Branch `wave5-polish`, on top of every wave 5 batch and the motion pass.

## Status

| # | Item | Status | Notes |
| --- | --- | --- | --- |
| 1 | Item panel and item modal motion | done | See "Motion" below. |
| 2 | Create linked item (gap row 71) | done | The link form's "Create new" opens the full create dialog (batch C) with the link in its Linked items field, read from the new item's side (`newItemLinkKind`: "this item is blocked by" becomes "blocks APP-9"). afterCreate() links it; the toast says "APP-26 created and linked" when every link worked. The small inline form is gone. "duplicates" and "is duplicated by" were added to the dialog's link kinds so every kind of the link form can be carried over. |
| 3 | Required fields (gap row 138) | done | validate() calls shared `missingRequiredFields(config, type, values)` with the same values the create call would send. Required fields always show (even if hidden by the person or in the compact view), carry an asterisk and `aria-required`; after a submit the missing ones get "X is required." under the field, `aria-invalid`, a summary alert, and focus moves to the first one. Notes clear as fields are filled. The server check stays. |
| 4 | Card covers | done | A picked colour, gradient or image shows on the board even when the automatic Card covers option is off; the option only controls the automatic first-image cover. The card menu always offers Cover. Settings hint updated. Picks are kept in the space settings since the follow-up below. |
| 5 | Bulk move to another space | done | BulkBar uses batch B's `mapStatus` and `mapType` (item/moveSpace.ts): one row per distinct status and work type among the selected items, defaults as in the single-item move, editable, sent per item with `moveOp`. Items not loaded in the page (search) get plain transfers as before. |
| 6 | List group folds remembered | done | `lib/list/groupFolds.ts`: localStorage per person, space and grouping (`boardapp:list-folds:<login>:<space>:<group>`), every access in try/catch, capped at 200. Restored folds apply without motion. |
| 7 | Flaky tests | done | See "Flaky tests" below. |
| 8 | Full verification | done | See "Verification". |

## Motion (item 1)

- Side panel: Svelte `transition:fromRight|global` (motion.ts): translateX 100% to 0, slow 260 ms, `cubicOut`, out the
  same edge. Gated like the folds: a panel open when a page loads (a shared link) is simply there; opened or closed by
  a click or Escape, it slides. The panel is fixed over the board, so nothing reflows per frame.
- Closing feels instant: the moment the outro starts the panel loses its test id and label, gets `aria-hidden` and is
  inert; the URL and focus change at once. Nothing waits for the animation.
- Switching between panel and centered dialog swaps at once (no slide out behind the dialog).
- Centered dialog: the existing `motion-backdrop` (fade) and `motion-modal` (scale 95 to 100 percent, 250 ms,
  `--ba-ease-out`) on enter; it closes at once.
- Switching items in an open panel: the old content is replaced at once and the new content fades in (fast 120 ms,
  Web Animations on opacity, `fadeInChildren`). I chose this over a true cross-fade on purpose: a cross-fade keeps two
  copies of the item view in the DOM and accessibility tree for 120 ms (two "Close" buttons, two headings), which
  confuses screen readers and every test that looks something up by role. Pointer only: j and k (keyboard) switch
  instantly, per the "no animation on keyboard-driven, frequent actions" rule.
- Reduced motion: all of it is off (durations 0, the CSS animations are already off in app.css).
- New in motion.ts: `fromRight`, `fadeInChildren`, `lastInputWasKey` (the input listener now records pointer or key).

## Flaky tests (item 7)

- W5-5: reproduced (2 of 6 runs under 4 workers): it read the column headings right after the config save. It now
  polls the headings until they show the end order.
- BL5-1 and BW-8: a right-click on a backlog row that had just moved could land while the row still slid (`animate:flip`)
  or while the previous menu was closing. New fixture `openRowMenu(page, key)`: waits for no open menu and no running
  animation on the row, right-clicks, and retries (with `toPass`) until that row's own menu shows. BW-8 also scoped its
  "Move to APP Sprint 2" click to the row's menu.
- NB-H1: "Mark all as read" updates the page at once and tells the server right after; the reload could cut that request
  off. It now waits until the mock server reports 0 unread before reloading.
- Folded and unfolded matches: the shared `column(page, name)` fixture matched both the open column ("To Do , 4 items")
  and the folded strip ("To Do, collapsed, ..."), which coexist during a fold. It now skips the strip. I checked the
  other fold toggles (backlog sections, swimlanes, list groups, sub-task disclosure, sidebar): each is one element whose
  state changes, or the specs already wait with `toHaveCount`. The item panel's outro drops its test id and label, so
  `panel()` and `getByTestId('item-panel')` never see a closing panel.
- Each fixed spec ran 5 times in a row (`--repeat-each=5 --workers=4`): 20 of 20 passed.

## Tests added or changed

- Unit: `app/test/group-folds.test.ts` (keys, save and load, broken and blocked storage, cap);
  `app/test/create-prefs.test.ts` (`newItemLinkKind`); `app/test/board-round4.test.ts` (`cardCoverMode`);
  `app/test/list-rank-move.test.ts` (`bulkMoveMapping`, `mappedMoveOps`, summary text);
  `worker/test/items.test.ts` (items carry the cover marker and never the body).
- Changed: `app/test/board-wave5.test.ts` now expects Cover in the card menu when automatic covers are off (deliberate
  behavior change, item 4). `e2e/item-wave5.spec.ts` W5B-7 now creates the linked item through the full dialog
  (item 2). The four flaky specs above and `e2e/fixtures.ts` (`openRowMenu`, `column`).
- New e2e: `e2e/polish-wave5.spec.ts` PW-1 to PW-9: panel slides in and is inert while sliding out; new item content
  fades in with one panel only; centered dialog backdrop and scale animations; nothing animates with reduced motion;
  required fields marked, listed, focused and blocking; Create new opens the full dialog with the link filled in;
  picked cover with the option off; bulk move status mapping with a changed row; list folds survive a reload per
  grouping.

## Verification

- `pnpm -r typecheck`: 0 errors. `pnpm test`: shared 286, app 476, worker 449, all pass.
- `npx playwright test e2e/polish-wave5.spec.ts --repeat-each=3 --workers=4`: 27 of 27.
- Whole Playwright suite, twice: 393 passed, 0 failed, 125 skipped (the visual specs that only run with VISUAL=1),
  both runs.

## Covers in the space settings

Follow-up after the owner's decision: list loads no longer fetch issue bodies (less data per page and less CPU
against the free plan's 10 ms per request).

- `SpaceConfig.covers`: issue node id to one short string (`"dusk"`, `"i:<attachment file name>"`, `"-"` for no
  cover), at most 300 entries (`MAX_COVERS`), values checked by the schema (shared/cover.ts: `encodeCover`,
  `decodeCover`, `coverFor`, `setCoverEntry`).
- `PUT /items/:iid/cover` with `{ sid, cover | null }` (handlers/items-cover.ts): anyone with write access to the
  space, not only admins; the item must be in the space. It goes through `updateConfig` (fresh README read, write,
  read back, applied once more on a same-rev clash), so two people picking covers at once both keep theirs. Before
  writing it checks the other entries with `nodes(ids:)` (100 ids per read, at most 3 reads) and drops items that
  were deleted or left the Project. A new cover in a full map is refused with 409 `covers_full` and a clear message;
  changing or removing a cover always works. Answers `{ rev, covers }`, which the app writes into its space cache.
- The admin settings patch can no longer change `covers` (left out of its schema), so a settings save never undoes
  a pick.
- MCP: there was no cover tool before; `set_card_cover` (write scope) now wraps the route.
- No body reads: `body` is gone from the shared issue fragment (items, search, single items) and from the
  attachments lookup; `Item.cover` and the attachments response's `cover` are gone. Old body markers are not read
  (none exist on real spaces). Saving an item body still removes one (`stripCover`) in the Worker and the mock.
- App: Card reads `coverFor(space.config.covers, item.id)`; colours show at once, a picked image reads that item's
  attachments (cached per item and picked file, so a new pick reads again); the cover dialog saves through the new
  route. Mock: the same route, rules and cap in app/src/lib/board/mock-board.ts.
- Tests: worker/test/items-cover.test.ts (writer sets, changes and clears; readers 403 with no write; item outside
  the space 404; bad image name 400 before any read; same-rev clash applied again on top of the other write; pruning
  of deleted and moved items in reads of 100; the cap and that a change still works; the admin patch cannot touch
  covers); items.test.ts (the items and space queries contain no `body`, an old marker is ignored, saving a body
  strips a marker); attachments.test.ts (no body read, no cover in the answer); shared/test/cover.test.ts (encoding,
  bad values, set and remove, pruning, the cap, the schema); app/test/board-round4.test.ts (picked image cache).
  e2e: W5-13 checks the settings map instead of the body, PW-7 seeds the map (and an old marker that is ignored),
  new PW-10 has a writer pick a cover that survives a reload.
- Verification: `pnpm -r typecheck` 0 errors; `pnpm test` shared 287, app 477, worker 457 pass; cover and board specs
  44 passed; whole Playwright suite once: 394 passed, 0 failed, 125 skipped (visual).

## For the owner

- Card covers cost: decided, covers moved to the space settings (section below).
- The item switch fades the new content in rather than cross-fading (reason above). Say if a real cross-fade is wanted.
- Required fields that belong to a feature the space has turned off (for example Sprint required while sprints are
  off) cannot be filled in the dialog; the dialog still names them in the alert, as the server does. A layout
  editor rule that refuses such combinations may be worth adding.
