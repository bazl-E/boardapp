# Wave 5, batch B: Item view

Branch `wave5-b`. Rows from `replica/live-recon-gap.md`: 55, 59, 60, 66, 68, 70, 71, 75, 77, 89, 90, 92, 93, 94, 190, 191, 192, 194.

Result: 18 of 18 rows done (some with the limits noted below). No new API routes were needed, so no new MCP tools; the MCP output marks the new history `from` / `to` values as untrusted text. No D1 migration was used.

## Rows

| Row | What | Status | Notes |
| --- | --- | --- | --- |
| 55 | Resizable side panel | done | Drag handle (ARIA window splitter: arrows, Shift+arrows, Home, End, double-click resets). Width saved per person in localStorage, clamped 360 px to 85% of the window. Full width below 768 px. |
| 59 | Status menu extras | done | "View workflow" for everyone (workflow settings page), "Add or edit statuses" for admins (board settings, `#statuses` anchor). |
| 60 | Change work type from the breadcrumb | done | The breadcrumb type icon is a menu of the work types at the same level. |
| 66 | Print and export | done | Print uses a print stylesheet that shows only the item. Export as Markdown, CSV (formula cells defused) or JSON. No PDF or Word export. |
| 68 | Sub-tasks: choose existing | done | "Choose existing" in the add form opens the shared ItemPicker and makes the chosen item a sub-task. |
| 70 | Duplicates link type | done | "duplicates" / "is duplicated by" are body markers like clones and causes, not a close. Added to the link form, search link types and live link parsing. |
| 71 | Create a linked item from the link form | done, with a change | "Create new" opens an inline form in the link form (summary, work type), then creates and links. It does not open the full create dialog, to avoid colliding with batch C's CreateDialog work. |
| 75 | Assignee picker | done | `app/src/lib/ui/PersonPicker.svelte`: search, Unassigned, Automatic. Automatic means the component lead of the item's component label. |
| 77 | Parent picker with show done | done | `app/src/lib/ui/ItemPicker.svelte`: search, done items hidden unless "Show done items" is ticked. |
| 89 | Activity order | done | Newest / oldest first toggle, saved per person. |
| 90 | History with old and new values | done, with limits | The item detail query now reads assigned, unassigned, labeled, unlabeled, renamed, milestoned, demilestoned, closed, reopened and parent added / removed events in the same GraphQL call (`timelineItems(last: 100)`), next to the status changes. `ItemDetail.events` is optional, so older clients and the mock keep working. Limits: Project field changes other than status (priority, points, sprint, custom fields) are not in GitHub's issue timeline, so they do not appear; only the last 100 events are read. |
| 92 | Comment replies | done | A reply is a normal GitHub comment with a hidden `<!-- boardapp:reply ID -->` marker, a short quote of the parent and an @mention of its author. Shown indented under the parent; replies to replies attach to the top comment. |
| 93 | Quick-reply starters | done | Starter chips under the empty comment box. |
| 94 | Suggested mention | done | Chips for the first assignee and the reporter (not me, not already mentioned). |
| 190 | Clone with options | done | Dialog: new summary, attachments, sub-tasks, links, comments, sprint. Adds a "clones" link. Attachments are copied by download and re-upload; copied comments credit the author and their mentions are defused so nobody is pinged again. Best effort: failures are counted in the toast. |
| 191 | Move to another space | done | Single-item dialog (space, repository, status, work type) behind a confirm dialog. Reuses the bulk move's `transfer` batch op, which now takes optional `statusId` and `type`; the Worker validates the status, sets it (with close / reopen by category) and sets the type, best effort. Status maps by same name, then same category; type by same name, then same level. |
| 192 | Delete all attachments | done | Button for writers, behind a confirm dialog. |
| 194 | Typed delete with Archive instead | done | Delete stays disabled until "delete" is typed; "Archive instead" archives. |

## Tests added

- Unit (vitest): `app/test/item-wave5.test.ts` (23 tests: history rows, replies, export, move mapping, panel width, clone options).
- Worker (GitHub mock): `worker/test/item-history.test.ts` (event mapping, one ItemDetail call with the timeline alias, fallback), plus new cases in `worker/test/batch-move.test.ts` (status and type mapping, unknown status) and `worker/test/search-needs.test.ts` (duplicates link type).
- E2E: `e2e/item-wave5.spec.ts` (W5B-1 to W5B-16, one or more per row).

## Existing tests updated

- `e2e/item-round3.spec.ts` IR-2: the status menu now has 4 items (adds View workflow and Add or edit statuses); IR-4: Clone opens the dialog first.
- `e2e/item-round4.spec.ts` I4-7: Clone opens the dialog first.
- `e2e/item-features.spec.ts` IV-7: delete now needs "delete" typed in the dialog.

## Files outside the item view

- `shared/src/domain.ts`, `shared/src/api.ts`, `shared/src/query/fields.ts`: ItemHistoryEvent, transfer op fields, duplicates link type.
- `worker/src/handlers/live.ts` (duplicates in the link marker regex), `worker/src/mcp/server.ts` (from / to untrusted).
- `app/src/lib/backlog/mock-move.ts`: the mock transfer honours status and type.
- `app/src/lib/mock/markdown.ts`: the mock renderer hides HTML comments and renders blockquotes (for replies).
- `app/src/routes/s/[key]/settings/board/+page.svelte`: `id="statuses"` on the Statuses section.
- New mock installer `app/src/lib/item/mock-history.ts` records history events in mock mode.

## Test runs

- `pnpm -r typecheck`: 0 errors. `pnpm test`: shared 214, app 293, worker 397, all passed.
- E2E: `e2e/item-wave5.spec.ts` and the item, backlog and attachment specs pass. Final full suite: 279 passed, 0 failed, 125 skipped (4.3 min).
- The Playwright lock could not be taken: `mkdir` on the main checkout's `.e2e-lock` is outside this session's allowed folders and was refused. To stay clear of other workers, every run used a private config (git-ignored `e2e/artifacts/private.config.ts`, port 4191, its own app snapshot and output folder) instead of port 4174.
- BW-7 (backlog estimate) failed about 1 run in 3 after the history mock was added: the recorded events leaked into list responses through the mock's `toItem`. Fixed by keeping them on item detail only; BW-7 then passed 4 of 4 together with the batch spec, 4 times over.
- NB-H1 failed once in a full run and passed alone (looks flaky, not touched by this batch).
- The 125 skipped tests are the 124 visual screenshot tests (they run only with `VISUAL=1`) and IR-6's conditional skip when the seed item already has a parent.

## For the owner to decide

1. The bulk move bar (batch D's file) does not send the new status and type mapping yet. Should it use `mapStatus` / `mapType` from `app/src/lib/item/moveSpace.ts`?
2. History of Project fields (priority, points, sprint, custom fields): GitHub does not record them in the issue timeline. Showing them would mean logging our own writes in D1. Wanted?
3. Row 71: keep the inline create form in the link form, or switch to the full create dialog once batch C lands?
