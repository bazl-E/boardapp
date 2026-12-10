# Wave 5, batch A: Board

Branch `wave5-a`, rows from `replica/live-recon-gap.md` section 1 (batch A in section 3).

## Rows

| Row | What | Status | Notes |
|---|---|---|---|
| 4 | Composer pickers | done | `Composer.svelte`: work type, assignee and due date pickers; Enter creates and keeps the composer open with focus; Escape or leaving it empty closes it. |
| 5 | Insert between cards | partly | A "+" between two cards opens the composer there; the new item is ranked with `positionBetween` (`composer.ts` `insertTarget`) and sent as `afterItemId`. Only shown with no swimlanes: inside lanes a neighbour in the lane is not a neighbour in the column rank, so the gap would be misleading. |
| 8 | Card hover actions | done | Pencil and "..." show on hover and keyboard focus (always shown on touch screens). |
| 9 | Inline summary edit | done | Textarea with Save / Cancel, Enter saves, Escape cancels. |
| 10 | Card actions menu | done | Moved to `app/src/lib/board/cardMenu.ts`. Open, Edit summary, Copy link, Copy key, Assign to me / Unassign me, Top / Bottom of column, Move to (status), Link, Add / Change parent, Labels, Cover, Flag, Remove from sprint, Archive, Delete. Actions live in `app/src/lib/item/quickActions.ts`, now also used by the item view (labels, archive, flag, parent, link). |
| 12 | Pick the cover image | done | Cover dialog lists image attachments; the choice is a hidden marker in the issue body (`shared/src/cover.ts`). |
| 15 | Column menu | done | Admin "..." menu on the column header: Rename, Set limit, Move left / right, Configure columns. Writes the board config through `PATCH /spaces/:sid/config` (`columnOps.ts`). |
| 17 | Minimap | done | `BoardMinimap.svelte`, shown only when columns overflow; drag or arrow / Home / End keys. |
| 24 | Swimlanes by priority / work type / label | done | Added priority, work type and label. Team and sub-task were left out: team has no GitHub field (as the row says), and sub-task lanes are the existing "story" mode. |
| 26 | Group menu Recents | done | Last three groupings per person (localStorage), plus Clear grouping. |
| 27 | Board insights | done | Side panel: sprint progress, open work per person, longest in their column. |
| 29 | Column size fixed / flexible | done | View settings menu; saved in `board.view.columnSize`. |
| 30 | Scroll columns or whole board | done | View settings menu; saved in `board.view.scroll`. |
| 31 | Hide default card fields | done | View settings checkboxes (per person draft) and a "Default fields shown" fieldset in board settings (`board.view.hide`). |
| 32 | Save / reset view | done | Filters, grouping, collapsed columns and layout. Save view and Reset show only when the view differs from the saved one; Save view only for admins. The saved filter is applied when the board opens with no filter in the URL. |
| 33 | Stand-up mode | done | Panel steps through assignees (filters the board to each), optional 1 to 5 minute timer, End stand-up. Only when the Stand-ups feature is on. |
| 34 | Full screen | done | Fullscreen API with a CSS fixed overlay as fallback; Escape exits. |
| 40 | Status chips list work types | done | Board settings chips show "Used by: ..." when the space has per-type workflows. |
| 141 | Stand-ups feature toggle | done | Features list in Details settings. Off unless turned on (`features.standups === true`). Tabs were not touched. |
| 171 | Remove from sprint | done | In the card menu when the card is in a sprint. |
| 178 | Sub-tasks on the parent card | done | Toggle with the n/m count expands a list of sub-tasks (key, title, status). |
| 179 | Parent tag menu | done | Open, Change parent, Remove parent. |
| 180 | Done tick | done | Check icon next to the points on done cards; the card link label also says "done". |
| 181 | Cover colours / gradients / upload / remove | done | Six colours and four gradients from our own tokens, upload through the existing attachments upload, Use the first image, Remove cover. No Unsplash. |
| 183 | Rename a column in place | done | Double-click the column name (admins). Collapsed state and saved view follow the rename. |
| 184 | Add a status column | done | "+" after the last column (admins): creates the status through the board settings status code (`app/src/lib/settings/statuses.ts`, now shared with board settings), then the column. |
| 197 | Header actions on hover | done | Collapse and "..." fade in on hover and focus (no motion with reduced motion), with tooltips. |
| 198 | "-" toggles all lanes | done | Listed in the shortcuts dialog. |

## Contract and server

- `shared`: `BoardView` on `Board.view`, swimlanes `by` gains `type` and `label`, `features.standups`, `CoverChoiceSchema`, cover marker codec.
- `GET /items/:iid/attachments` now also returns `cover` (parsed from the issue body the query already reads, no extra subrequest). No new route, so no new MCP tool. The GraphQL change (select `body`) validates against the schema fixture.
- Mock: `app/src/lib/board/mock-board.ts` (new installer). No D1 migration.

## Tests

- Unit: `shared/test/cover.test.ts` (6), `app/test/board-wave5.test.ts` (24), new cases in `app/test/swimlanes.test.ts`, a cover case in `worker/test/attachments.test.ts`.
- e2e: `e2e/board-wave5.spec.ts`, W5-1 to W5-16.
- Results: `pnpm -r typecheck` 0 errors; `pnpm test` shared 220, app 299, worker 391 passed. Full Playwright suite: 276 passed, 3 failed, 125 skipped (the VISUAL screenshot spec). The 3 failures were older specs whose assumptions changed (below); after updating them the three files pass (32 of 32).

## Existing tests changed on purpose

- Card text now sits beside the stretched card link (buttons cannot live inside a link), so CO-2 (`board-round3`), F08-H3 (`create`), JF-10 (`filters-jira`) and F09-H1 (`item`) read the card box (the link's parent) instead of the link.
- `swimlanes.test.ts`: a board saved with swimlanes by priority now gets priority lanes (it fell back to none before).
- PT-1 (`platform-round4`): the Bug tracking template saves swimlanes by priority, so the new board opens grouped and the test checks the column headings rather than per-column collapse buttons.

## Process deviation

- The shared lock folder `boardapp/.e2e-lock` could not be created: the permission layer refused `mkdir` outside this worktree. Instead every Playwright run used a private, gitignored config (`e2e/artifacts/pw-private.config.ts`) serving the mock app on port 4195, so it could not clash with other worktrees' runs.

## Decisions for the owner

1. Priority lanes for existing boards: boards (and the Bug tracking template) saved with swimlanes by priority now show priority lanes. Keep, or change the template to no grouping?
2. Insert between cards only without swimlanes (see row 5). Fine, or wanted inside lanes too?
3. The item view's Delete still uses its own confirm (batch B is changing it); the board's Delete uses `confirmDialog`. Switch the item view to `quickActions.deleteItem` after batch B lands?
4. Covers show only when the board's Card covers option is on, including colour covers. Should a picked colour show even with the option off?
5. Stand-ups default to off for every space. Turn on by default for Scrum spaces?
