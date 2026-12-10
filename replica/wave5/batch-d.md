# Wave 5, batch D: list, backlog, sprints and bulk

Branch `wave5-d`. Rows from replica/live-recon-gap.md, section 1 and the batch D entry in section 3.

## Rows

| Row | What | Status | Notes |
| --- | --- | --- | --- |
| 101 | Reporter, resolution, created columns | Done | Reporter is the issue author; resolution reads GitHub's close reason (Unresolved, Done, Won't do, Duplicate). |
| 104 | Column header menu, resize | Done | "<Column> column options" menu: sort asc / desc, move left / right, reset width, remove. Resize handle by pointer or arrow keys (16 px steps, 60 to 800 px). Widths are part of the saved view. |
| 105 | Column picker with many fields | Partly | Added components, affects versions, start date, created, resolved, sub-task progress and every Project custom field (`cf:<id>`), with a "Find a field" box. Watchers, votes and link count are skipped: they are not in the list data and would cost one GitHub call per row. |
| 106 | Inline edit in every cell | Done | Summary (F2, double click or pencil), sprint, due date, start date, labels, parent, fix version, plus the earlier status, priority, assignee and points. |
| 107 | Row menu | Partly | "Actions for KEY" button, right-click and Shift+F10: open, full page, copy link / key, comment, flag, add sub-task, link, send to top / bottom, clone, archive, delete (admins). Convert, move and link open the item view, where those dialogs already live, instead of acting inline. |
| 111 | Group by labels and dates, "+" per group | Done | Labels (first label), due date buckets, created date buckets. "+" creates with the group's value; date buckets have no "+". |
| 112 | Save list for everyone or reset | Done | Personal view in localStorage (migrates the old columns key); admins save the shared view into SpaceConfig `listView` with PATCH config. "View changed" shows Save / Reset. |
| 115 | Format rules | Done | Up to 20 rules (field, condition, value, colour, row or cell), first matching row rule wins. Kept in the view (personal or shared). |
| 116 | Chart of the list | Done | Bar (reports BarChart), pie or table, counted over the filtered rows by a chosen column. |
| 118 | Load more with count | Done | "n of m work items", pages of 50, "Load N more". |
| 119 | CSV export | Done | Shown columns, filtered rows, `<KEY>-list.csv`. |
| 158 | Backlog row menu | Done | Copy key, add / remove flag, move up / down one, split, delete (admins). |
| 159 | Split from the backlog | Done | Opens the item view's SplitDialog. |
| 161 | Bulk due date, parent, clear | Done | "Set due date…" (with clear), "Set parent…" (with clear), "No priority (clear)". |
| 163 | Bulk "Send notifications" | Done | `notify:false` on POST /batch skips our in-app, push and email notices. The hint says GitHub's own notifications cannot be turned off. |
| 165 | Sprint times, automatic start and complete | Done | Start / end times stored in the sprint meta. The hourly cron acts only as the space's consenting automation actor (checked against the consent row and its permission), one action per space per run, up to 3 spaces per run. Completing moves open items to the backlog (the Complete dialog's default). Without an actor the server refuses `auto` (409) and the dialog explains why. |
| 172 | Sprint commitment and work types | Done | Committed points and count are saved when the sprint starts; insights show "at the start vs now" and the work type mix. Sprints started before this change show a note instead. |
| 173 | Empty sprints, density | Done | "Show empty sprints" and Comfortable / Compact, saved with the backlog view. |
| 174 | Epic reorder | Done | Drag and drop, or Alt+Up / Alt+Down, in the epic panel (posts a rank). |

## Backend

- shared: `Sprint` / `SprintMeta` gained auto, startAt, endAt, committed; new `ListView` and `FormatRule`; `SpaceConfig.listView`; `notify` on POST /batch; `sprintAuto.ts` (which sprint is due to start or complete, commitment).
- worker: sprint PATCH and start accept the times and auto (refused without an automation actor), start records the commitment, `sprint-auto.ts` runs from the hourly cron, batch honours `notify`. `writeConfig` now returns the parsed config (fixed a false "someone else changed the settings" clash caused by key order).
- MCP: edit_sprint, start_sprint and batch_update take the new fields through the contract; descriptions updated.
- mock: `app/src/lib/sprint/mock-sprint-auto.ts` (new installer). No D1 migration needed.

## Tests added

- shared/test/sprint-auto-listview.test.ts (8), worker/test/sprint-auto.test.ts (8), app/test/list-wave5.test.ts (24).
- e2e/list-wave5.spec.ts (9) and e2e/backlog-wave5.spec.ts (7).
- `pnpm -r typecheck`: 0 errors. `pnpm test`: shared 222, app 292, worker 398, all passing.

## Not run: Playwright

The Playwright lock folder is in the main checkout, which this session may not write to: `mkdir .../boardapp/.e2e-lock` was refused by the permission system. I did not run Playwright without the lock (the port is shared with other worktrees). The new specs parse (`playwright test --list` shows all 16), but neither they nor the existing list, backlog and bulk specs have been run against this branch. Someone needs to run them before merging:

```
mkdir /Users/bazie/Downloads/Books/boardapp/.e2e-lock
npx playwright test e2e/list-wave5.spec.ts e2e/backlog-wave5.spec.ts e2e/features.spec.ts e2e/list-round3.spec.ts e2e/list-round4.spec.ts e2e/backlog.spec.ts e2e/backlog-wave2.spec.ts e2e/toolbar.spec.ts e2e/item-round4.spec.ts --reporter=line
rmdir /Users/bazie/Downloads/Books/boardapp/.e2e-lock
```

## For the owner to decide

1. Watchers, votes and link count columns (row 105): worth one extra GraphQL field set per page of items, or leave them out?
2. Automatic sprint runs act within the hour after the set time, for at most 3 spaces per hourly run. Raise the cap if many spaces use it.
3. Automatic completion always moves open items to the backlog. Should it offer "next sprint" as the destination?
4. Format rules live with the view, so a personal view's rules hide the space's rules for that person. Keep, or merge the two?
