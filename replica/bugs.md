# Bugs

Found by the end-to-end suite in `e2e/` against the app in mock mode (`VITE_MOCK=1`, seed data).
Each bug has a test that is kept and marked `test.fail()` with the bug id, so the suite stays green
and the test starts failing (unexpected pass) once the bug is fixed: then remove the `test.fail()` line.
Screenshots are written to `e2e/artifacts/` (gitignored) by those tests on every run.

| id | severity | one line | test |
| --- | --- | --- | --- |
| BUG-01 | S2 | Filter menu has no Epic section on the board or backlog | `filters.spec.ts` F11-H5 |
| BUG-02 | S3 | Create dialog focuses the Space select, not the title | `create.spec.ts` F08-E3 |
| BUG-03 | S3 | Escape in the item title editor saves the draft instead of cancelling | `item.spec.ts` F06-E3 |
| BUG-04 | S2 | Start sprint dialog: changing the start date resets the whole form | `backlog.spec.ts` F05-E2 |
| BUG-05 | S3 | At phone width the board page scrolls sideways into blank space | `states.spec.ts` ST-6b |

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
Status: open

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
Status: open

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
Status: open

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
Status: open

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
Status: open

## To check (not reproduced as a bug)

- Creating a label in the create dialog and pressing Create before the label request returns drops the new label (the picker adds it only after `PUT /labels` resolves). The test waits for the picker; a fast user might not.
- Dropping a card on one status zone of a two-status column needed a longer hover (about 0.5 s) before the drop registered. Works, but may feel unresponsive.
- With the item panel open the page has two `h1`s (the board title and the item title).
- `Row.svelte` puts `aria-selected` on a link, which the role does not support (Svelte warns at build time); selection is not announced.
