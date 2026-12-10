# Wave 5, batch G: Work log, time tracking, item layout, field history

Branch `wave5-g`. Rows from `replica/live-recon-gap.md`: 54, 91, 189, plus History for Project fields and the single delete path.

Result: all five parts done, with the limits noted below. One D1 migration (0015). Seven new API routes in the contract, four new MCP tools.

## Rows

| Row | What | Status | Notes |
| --- | --- | --- | --- |
| 91 | Work log | done | Each entry is a GitHub comment: a hidden `<!-- boardapp:worklog {...} -->` marker (minutes, date started, remaining if set, author) plus a readable line such as "Logged 2h 30m on 10 Dec: note". Log work dialog: time spent (`1w 2d 3h 30m`, a day is 8h, a week 5 days), date started, remaining (reduce automatically or set to), note. Work log tab in Activity with Edit and Delete (own entries, or any entry for space admins), behind the app's confirm dialog. Marker comments are hidden from Comments; the All tab shows them as "logged" rows. |
| 189 | Time tracking | done | Totals live in three Project NUMBER fields in hours: Original estimate, Time spent, Remaining. They are created on first use (all three at once) when the person can write to the space; the dialog and the Details bar say so beforehand. Time tracking bar in Details with logged, remaining and an inline editable estimate. List column picker: Original estimate, Time spent, Remaining (sortable, shown as durations; the raw fields no longer show twice as custom columns). Reports gets a Time view (`?view=time`): per person, per sprint and a person by sprint table, a sprint filter, Export CSV (formula cells defused). |
| 189 | Recount and concurrency | done | The totals are always counted from the entries, never added to: Time spent is the sum; Remaining starts from the estimate, drops by each entry (not below 0), and an entry that sets remaining restarts the count from its value. Every write re-reads the comments, recounts, writes the fields, then re-reads once more and writes again if a concurrent entry appeared, so two people logging at once both count. A write that finds the stored totals out of step (for example edited on github.com) fixes them and the toast says so. Admins get a Recount button; everyone sees a warning when the fields and the entries differ. |
| 54 | Item layout | done | "Item layout" menu in the item panel header: Side panel (default) or Centered dialog. Saved per person in localStorage (`boardapp:item-layout:<login>`, every access in try/catch). The dialog is the same ItemView over a dimmed backdrop with the modal motion tokens (reduced motion respected through them): Escape and the backdrop close it, Tab is trapped and focus returns on close, `?item=` in the URL works as with the panel. Board, backlog and list all use it. |
| - | History for Project fields | done, with a limit | Changes the app or MCP makes to priority, story points, sprint, due date, start date, the estimate and custom fields are stored in D1 (`field_changes`, migration 0015) from PATCH fields, the batch route, the start date and custom field routes, automation rule actions and the estimate route. Item detail reads them in the same request and merges them into History by time. The History tab says that field changes made directly on github.com (other than status, which comes from the timeline) are not recorded. |
| - | One delete path | done | The item view's Delete now calls the shared `deleteItem` from `cardMenu.ts`, keeping batch B's typed confirmation with Archive instead. |

## API and MCP

- Contract (`shared/src/worklog.ts`, spread into `routes`): `GET/POST /items/:iid/worklog`, `PATCH/DELETE /items/:iid/worklog/:cid`, `PUT /items/:iid/estimate`, `POST /items/:iid/worklog/recount`, `GET /spaces/:sid/worklog` (report). Worker in `worker/src/handlers/worklog.ts` with `implement`; mock in the new installer `app/src/lib/item/mock-worklog.ts`.
- Permissions on the server: reading needs read access; logging, editing and the estimate need write access (403 "Logging work needs write access to this space"); editing or deleting someone else's entry and Recount need admin.
- MCP: `get_work_log` and `time_report` (read), `log_work` and `set_estimate` (write). `note` and `field` are marked as untrusted text.
- GraphQL: new documents WorklogComments, WorklogReport and the dynamic SetTimeFields mutation all validate against the schema fixture. A log write uses about 6 to 9 subrequests (more on first use while creating fields); the report reads up to 10 item pages plus one call per 100 items.

## Tests added

- Shared: `shared/test/worklog.test.ts` (18: durations, marker, recount, totals, report and CSV).
- Worker (GitHub mock): `worker/test/worklog.test.ts` (16: first use creates fields, auto and set remaining, two people logging at once, mismatch recount, reader 403, bad input, list, edit and delete permissions, estimate history, admin-only recount, report, field history from PATCH, detail merge and batch). `worker/test/graphql-schema.test.ts` gained a SetTimeFields sample.
- App: `app/test/worklog.test.ts` (10: form checks, cache updates, the mock routes, layout preference helpers).
- E2E: `e2e/worklog.spec.ts` (W5G-1 to W5G-6), `e2e/item-layout.spec.ts` (W5G-L1 to W5G-L3, L3 at 375 px: the dialog fills the screen with no sideways scroll), and W5G-H1 in `e2e/item-wave5.spec.ts` (priority, points, sprint and estimate changes in History, plus the note).

## Existing tests updated

- `e2e/keyboard.spec.ts` KB-3: Details now ends with the Time tracking row.

## Files outside this batch's own files

- `app/src/routes/s/[key]/list/+page.svelte`: two lines (import `cellText`, use it in the default cell branch for the time columns).
- `app/src/routes/s/[key]/reports/+page.svelte`: the Time tab and view.
- `app/src/lib/list/columns.ts`, `app/src/lib/list/view.ts`: time columns.
- `app/src/lib/item/mock-history.ts`: records field events in mock mode. `app/src/lib/item/jk.ts`: the modal guard ignores the item dialog itself.
- `worker/src/automation-rules.ts`, `worker/src/handlers/items.ts`, `worker/src/handlers/items-custom.ts`: field history recording.
- None of CreateDialog, MarkdownEditor, BulkBar, TopBar or the settings pages were changed.

## Test runs

- `pnpm -r typecheck`: 0 errors. `pnpm test`: shared 252, app 378, worker 432, all passed.
- E2E (port 4189 through `e2e/.port`): my specs all pass. Full suite: 336 passed, 2 failed, 125 skipped (5.9 min). The skips are the 124 visual screenshot tests and IR-6's conditional skip.
- The 2 failures are not from this batch: BL5-5 (backlog bulk due date) and LW-3 (list inline summary edit opens the panel) fail on this branch's base and were fixed on main afterwards in a03fcf5 ("List and bulk fixes found when running batch D's specs after the merge"). They should pass after the merge. W5-5 (board column move) failed once in a mixed run and passed 3 of 3 alone: it reads the column headings right after the config changes, without waiting.
- Found while writing the specs: in mock mode the settings mock installs the custom-fields route after the item mock, so the time fields never appeared and the time bar stayed empty. Fixed in `mock-worklog.ts` (the fields also join the space's own field list, as CreateField does on GitHub).

## Limits

- Only the first 1,000 comments of an item are read for its work log; the report reads the newest 100 comments per item and up to 10 pages of items, and says when it is partial.
- Field changes made on github.com stay invisible in History (GitHub has no timeline events for Project fields). Status changes are not duplicated in field history.
- Time spent and Remaining are not written to History (they change with every entry); the estimate is.

## For the owner to decide

- The time report groups time by the item's current sprint, not by the date the work was logged. A by-date view would need a date range picker.
- People with read access cannot log time (logging writes a comment and Project fields). Jira lets some roles log on items they cannot edit; that would need a permission setting.
- Durations use 8-hour days and 5-day weeks, fixed. Jira makes these configurable per site.
- Notifications are not sent for work log comments.
