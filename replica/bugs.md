# Bugs

Found by the end-to-end suite in `e2e/` against the app in mock mode (`VITE_MOCK=1`, seed data).
Each bug has a test that was marked `test.fail()` with the bug id while the bug was open; once fixed,
the marker is removed and the test must pass. BUG-01 to BUG-05 are fixed (see each Status line).
Screenshots are written to `e2e/artifacts/` (gitignored) by those tests on every run.

| id | severity | one line | test |
| --- | --- | --- | --- |
| BUG-01 | S2 | Filter menu has no Epic section on the board or backlog | `filters.spec.ts` F11-H5 |
| BUG-02 | S3 | Create dialog focuses the Space select, not the title | `create.spec.ts` F08-E3 |
| BUG-03 | S3 | Escape in the item title editor saves the draft instead of cancelling | `item.spec.ts` F06-E3 |
| BUG-04 | S2 | Start sprint dialog: changing the start date resets the whole form | `backlog.spec.ts` F05-E2 |
| BUG-05 | S3 | At phone width the board page scrolls sideways into blank space | `states.spec.ts` ST-6b |
| BUG-06 | S2 | List view: clicking a column header never re-sorts the rows | `features.spec.ts` LV-H2 |
| BUG-07 | S3 | Bell: opening an unread notification can leave the unread count unchanged | `features.spec.ts` NB-H1 |
| BUG-08 | S3 | Board search: a cleared search comes back if the Lanes select changes within 200 ms | `features.spec.ts` SL-H1 |
| BUG-09 | S4 | Mock inbox: "assigned you APP-3: Sign in with GitHub" opens the Billing epic | `features.spec.ts` NB-H1 |

### BUG-01: Filter menu has no Epic section on the board or backlog

- Severity: S2
- Flow / case: F11 / F11-H5
- Screen: S05 board, S06 backlog
- Build: 21061db  Browser / device: Chromium 159 (Playwright 1.65.2), 1440px

Steps
1. Open `/s/APP/board` in mock mode.
2. Click "Filter".

Expected: an "Epic" section listing APP-1, APP-2, APP-3 and "No epic"; checking APP-1 leaves APP-4 to APP-7.
Actual: no Epic section. The work type, priority, status, label, component, version, flagged and due sections show.
Evidence: `e2e/artifacts/BUG-01.png`, test `F11-H5 filter menu: by epic`.
Suspected cause: `facets(items)` in `app/src/lib/filters/apply.ts:32` takes the epics from the items it is given, but the board (`board/+page.svelte:38`) and backlog (`backlog/+page.svelte:33`) pass `scope`, which already drops every Epic. Build the epic list from `ctx.items` instead.
Status: Fixed in e0be38b: `facets()` takes the epics from every item in the space (`FilterBar` passes `ctx.items`). The `test.fail()` marker is removed.

### BUG-02: Create dialog focuses the Space select, not the title

- Severity: S3
- Flow / case: F08 / F08-E3
- Screen: S12 create
- Build: 21061db  Browser / device: Chromium 159, 1440px

Steps
1. Open the board, press `c` (or click "+ Create").
2. Start typing.

Expected: the title field has focus (it carries `autofocus`), so typing fills the title.
Actual: the Space select has focus; keyboard users need two Tabs before typing.
Evidence: `e2e/artifacts/BUG-02.png`, test `F08-E3 the title field has focus when the dialog opens`.
Suspected cause: `app/src/lib/ui/Modal.svelte:24` calls `querySelector('[autofocus], input, textarea, select, button...')`, which returns the first match in document order, not the first `[autofocus]`. Query `[autofocus]` first, then fall back.
Status: Fixed in 146a247: `Modal` queries `[autofocus]` first, then the first field. The `test.fail()` marker is removed.

### BUG-03: Escape in the item title editor saves the draft instead of cancelling

- Severity: S3
- Flow / case: F06 / F06-E3
- Screen: S13 item panel and full page
- Build: 21061db  Browser / device: Chromium 159, 1440px

Steps
1. Open APP-7 from the board.
2. Click the title, replace it with "Should not be saved".
3. Press Escape.

Expected: the edit is dropped and the old title stays.
Actual: the new title is saved (the heading, the card and the API all show "Should not be saved").
Evidence: `e2e/artifacts/BUG-03.png`, test `F06-E3 Escape while editing the title cancels the edit`.
Suspected cause: in `app/src/lib/item/ItemView.svelte` the Escape handler sets `editingTitle = false`; the input unmounts, fires `blur`, and `onblur={saveTitle}` (line 281) saves `titleDraft`. Reset `titleDraft` to the current title on Escape, or have `saveTitle` ignore a cancelled edit.
Status: Fixed in 567b187: `saveTitle` returns unless the editor is open, so the blur after Escape (or Enter) saves nothing. The `test.fail()` marker is removed.

### BUG-04: Start sprint dialog: changing the start date resets the whole form

- Severity: S2
- Flow / case: F05 / F05-E2
- Screen: S10 start sprint
- Build: 21061db  Browser / device: Chromium 159, 1440px

Steps
1. Backlog: complete "APP Sprint 1" (open items to the backlog).
2. "Start sprint" on "APP Sprint 2".
3. Name it "Billing sprint", Duration "1 week", then set Start date to 2026-12-21.

Expected: start 2026-12-21, end 2026-12-27, the name stays "Billing sprint".
Actual: the start date jumps back to 2026-12-15, duration back to 2 weeks, end 2026-12-28, the name back to "APP Sprint 2". The start date cannot be changed at all.
Evidence: `e2e/artifacts/BUG-04.png`, test `F05-E2 changing the start date keeps the other fields`.
Suspected cause: the reset `$effect` in `app/src/lib/sprint/SprintDialog.svelte` reads `start` on line 27 (`sprintEnd({ startDate: start, ... })`), so every change to `start` re-runs the reset. Compute the end from a local variable, or wrap the reset in `untrack`.
Status: Fixed in fc5864d: the reset effect tracks only `open` and the sprint id and fills the form inside `untrack`. The `test.fail()` marker is removed.

### BUG-05: At phone width the board page scrolls sideways into blank space

- Severity: S3
- Flow / case: states / ST-6b
- Screen: S05 board
- Build: 21061db  Browser / device: Chromium 159, 375 x 812

Steps
1. Open `/s/APP/board` at 375px wide.
2. Swipe the page (not the board) to the left.

Expected: only the board scrolls sideways; the page stays put (no horizontal page scroll).
Actual: the document is 891px wide; the whole page, top bar included, scrolls 400px sideways into blank space.
Evidence: `e2e/artifacts/BUG-05.png`, test `ST-6b phone width: the page itself does not scroll sideways`. `document.documentElement.scrollWidth` is 891 while `body.scrollWidth` is 375.
Suspected cause: the `sr-only` column counts inside each column `h2` (`board/+page.svelte:289`) are `position: absolute` with no positioned ancestor inside the board's `overflow-x-auto` scroller, so off-screen columns' spans are laid out against the page, not clipped. Add `relative` to the scroller (or to each column section).
Status: Fixed in 78784ef: both board scrollers (columns and lanes) are `relative`, so the sr-only counts are clipped. The `test.fail()` marker is removed.

### BUG-06 to BUG-09: found by the fix worker's new tests (features added after the first suite)

All four were found while writing `e2e/features.spec.ts` and fixed in 913dda0; the tests pass without markers.

- BUG-06 (S2, S16 list): `rows` sorted the result of `applyFilter` in place. With no filter that is the cached
  `ctx.items` array, so the `$derived` kept the same reference and the table never re-rendered after a header
  click (a `?sort=` in the URL on load did work). It also reordered the query cache. Now sorts a copy.
  Status: Fixed in 913dda0. Checked at 55dbcab: `list/+page.svelte:39` sorts `[...applyFilter(...)]`, LV-H2 has no
  `test.fail()` marker, and the full Playwright suite passed (90) at ec63724, after which the list view, filters and
  `e2e/features.spec.ts` are unchanged.
- BUG-07 (S3, S24 bell): opening the menu starts a refetch; when it returned after the local "mark read" it put
  the old count back, and nothing refetched until the 60 s interval. `Bell.svelte` now cancels the in-flight
  fetch before the optimistic update and refetches after the POST (same for Mark all as read).
  Status: Fixed in 913dda0; NB-H1 passes without a marker (Playwright 90 passed at ec63724).
- BUG-08 (S3, S05 board): the search box re-copied the URL text on every URL change. Clearing the box and then
  changing Lanes within the 200 ms debounce restored the old text, and the pending write then kept it. The box
  now follows the URL only when the URL's text changes and skips the echo of its own write.
  Status: Fixed in 913dda0; SL-H1 passes without a marker (Playwright 90 passed at ec63724).
- BUG-09 (S4, mock seed): notification N_3 had number 3 (the Billing epic) with APP-4's title; now number 4.
  Status: Fixed in 913dda0; NB-H1 passes without a marker (Playwright 90 passed at ec63724).

### BUG-10 to BUG-16: real-GitHub check of rounds 3 and 4 (2026-12-10)

Found by driving the sandbox space (bazl-E/boardapp-sandbox) against real GitHub. The mock API passed all of them.

- BUG-10 (S2, archive): "Show archived items" was always empty. GitHub's Project `items` leaves archived items out
  unless `archivedStates: [ARCHIVED]` is passed; the mock returned them. Fixed in 5641e96 (new `ArchivedItems`
  query, the worker test now models GitHub's default). Checked live: archive, list, restore from the dialog.
- BUG-11 (S2, search): lower-case keywords (`type in (Bug, Task)`, `sprint in openSprints()`, `status changed`)
  were sent to GitHub as plain words and found nothing. They are query syntax when the text parses, plain words
  otherwise ("crash in login page"). Fixed in 5641e96.
- BUG-12 (S2, search): `openSprints()`, `futureSprints()` and `closedSprints()` had no sprint states in
  cross-space search. The hits' Projects are read for them, only when the query names one. Fixed in 5641e96.
- BUG-13 (S3, query language): `issue in updatedBy(...)` failed to parse; `issue` is now a name for `key`, as in
  Jira. Fixed in 5641e96.
- BUG-14 (S2, media viewer, reported by the owner): the video had no visible time bar. app.css resets Tailwind's palette
  and never defined white or black, so `bg-white/25`, `bg-white`, `bg-black/80` and `text-white` drew nothing
  (time bar, button hovers, hover-time label). Fixed in 15e58ce, with a guard test that every palette color used
  in the app is defined in the theme. Checked live: the bar shows, clicking at 75% jumps to 0:04 of 0:05.
- BUG-15 (S1, MCP): connecting an MCP client failed at GitHub with "The redirect_uri is not associated with this
  application": the connection's GitHub step used `/api/auth/callback/mcp`, which GitHub refused although it is a
  sub-path of the registered callback. It now uses the registered `/api/auth/callback` with an `mcp.` state.
  Fixed in dae13cf.
- BUG-16 (S4, wording and UI): the required-field message read "needs comment. Open the item to fill them in"
  (0673eab: "needs a comment. Open the item to add it."), and CSV import offered "Resume import" after every
  row was in (a3bdcbc: "All rows imported", disabled).

### BUG-17 to BUG-20: moving items between repositories, real GitHub (2026-12-10)

Checked with a second private sandbox repo (bazl-E/boardapp-sandbox-2), linked to the SMK space.

- BUG-17 (S2, space settings): repositories could only be chosen when a space was created, so "Move to another
  repository" had nowhere to go in a one-repository space, although the create page said "add more later in
  settings". Details now has a Repositories section (link, make default, unlink; a warning that keys gain the
  repository name). The route is now admin only and refuses repositories of another owner. Fixed in 94858a0.
- BUG-18 (S2, move): the move worked on GitHub but the app said "This issue is not in the space" and kept the
  dialog open: GitHub attaches the moved issue's Project item a moment later. The app now waits for it (and adds
  it to the Project as a last resort). Fixed in ebbc030. Checked live: SMK-7 to sandbox-2 and back as
  SMK-boardapp-sandbox-8, keeping status, priority, points, labels, type and parent.
- BUG-19 (S3, speed): in a two-repository space a short key (/browse/SMK-7) showed a blank page for up to 20 s:
  /browse looked the item up only to check it, then the item page fetched it again, and the server read the
  space twice per lookup. Now /browse goes straight to the item page (skeleton, then its own not-found), the
  lookup reads the space once, and every item open reads space and detail in parallel. Fixed in 39621d0:
  lookup 3.9 to 7.3 s became 2.1 to 2.8 s; /browse shows the item in about 3.7 s.
- BUG-20 (S4, tests): the session-lifetime tests called GitHub over the network with a fake token and timed out
  on a slow connection. Fixed in 00fecf4.

### BUG-21 to BUG-26: found in use and while merging wave 5 (2026-12-10)

- BUG-21 (S2, reported by the owner): renaming a space kept the old name in the sidebar's Spaces list, which shows GitHub
  Project titles. Saving a new name now renames the Project too (de42ad8).
- BUG-22 (S2, reported by the owner): long multi-repo keys (SMK-boardapp-sandbox-3) wrapped over neighbouring backlog rows.
  A shared ItemKey never wraps and shortens the repo part in tight spots (183cfa5).
- BUG-23 (S2, reported by the owner): the Summary tab scrolled the whole window and the sidebar with it; screen-reader-only
  tables stretched the page. Also on Reports, Backlog and Board settings. Fixed for all pages, with a spec over 15
  pages (7064c97).
- BUG-24 (S2, batch D, found by running its specs after the merge): in the list, Enter in an inline editor also
  reached the cell, which opens the item on the summary column (a03fcf5).
- BUG-25 (S2, batch D): list date cells saved on every change, so typing a date saved intermediate values such as
  year 0002; they now save on Enter or blur, only when changed (a03fcf5).
- BUG-26 (S3, batch D): the bulk Parent dialog's label wrapped the select, so its name read out every option
  (a03fcf5).

## To check (not reproduced as a bug)

- Creating a label in the create dialog and pressing Create before the label request returns drops the new label (the picker adds it only after `PUT /labels` resolves). The test waits for the picker; a fast user might not.
- Dropping a card on one status zone of a two-status column needed a longer hover (about 0.5 s) before the drop registered. Works, but may feel unresponsive.
- With the item panel open the page has two `h1`s (the board title and the item title).
- `Row.svelte` puts `aria-selected` on a link, which the role does not support (Svelte warns at build time); selection is not announced.
