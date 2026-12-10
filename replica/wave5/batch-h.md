# Wave 5, batch H: bulk merge and onboarding cards

Branch `wave5-h`. Rows 110 and 148 from `replica/live-recon-gap.md` (owner decisions of 2026-12-10). Both are built. The new Playwright spec could not be run in this session (see "Not verified"), so the owner or the merge step should run it once.

## Rows

| # | feature | status | what was built |
|---|---|---|---|
| 110 | Bulk merge work items | done | "Merge…" in the bulk bar's More menu (list and backlog, shown to people with write access when 2 to 11 items are selected). MergeDialog: pick the item to keep (radio list, first selected by default), "Review changes" asks the server for the plan (dry run) and lists every change per merged item: description appended, labels and assignees added, sub-items moved, "is blocked by", "blocks", "relates to", clones and causes links moved, web links copied, and "Closed as a duplicate of KEY, with a comment linking there". Nothing changes before "Merge N items". The merge then runs step by step with progress; Back returns to the choice. |
| 148 | Onboarding spotlight cards | done | Tour.svelte: six cards (Create, Board tab, Backlog tab, Filters, a board card for the item panel, the profile menu for the ? shortcuts), with Next, Back, Skip tour and Done, a spotlight ring around the target (a card without a target on the page sits in the middle). Focus moves to Next and stays in the card (Tab and Shift+Tab wrap); Escape skips; single-key shortcuts wait while it shows. Starts once per person (localStorage `boardapp:tour-seen`, every access in try/catch) on a space page at 1024 px and wider; never by itself when `navigator.webdriver` is set (every Playwright run) unless a test sets `boardapp:tour-test`. "Take the tour" in the profile menu replays it anywhere. The card's pop and the spotlight's slide stop with prefers-reduced-motion. |

## How the merge works

- Route `POST /spaces/:sid/merge` (shared/src/merge.ts, worker/src/handlers/items-merge.ts), body `{ keepId, mergeIds (1 to 10), dryRun?, step? }`, answer `{ plan, steps, next, item?, failed? }`. Steps: 0 updates the kept item (descriptions under `### Merged from KEY: title` with a hidden marker so a repeated step adds nothing twice, one merged links block, labels and assignees by REST); 1..n handle one merged item each (sub-issues moved with `addSubIssue(replaceParent: true)`, dependencies removed and re-added on the kept item, the other side of clones / causes markers retargeted, a comment, `closeIssue` with `stateReason: DUPLICATE` and `duplicateIssueId`, and a done status like the close route); the last step posts one comment on the kept item listing the merged items. The browser follows `next` one request at a time, like the bulk batch.
- Subrequest budget: each step is 2 reads (space, one `nodes` read of all items) plus at most one read of other bodies, plus mutations in requests of 40 aliases. An item with 100 sub-items, 100 dependencies and 20 clone links takes 14 GitHub calls; a worker test checks every step stays at or under 50.
- Every step re-reads GitHub and plans again, so links that were already moved are not sent twice.
- Write permission: the route refuses read access (403); every item must be in the space's Project (404). Type labels (`type:`) are not carried over (the kept item keeps its type). GitHub's 10-assignee limit is respected. Links to the kept item or between merged items are dropped. If the kept item is a sub-issue of a merged item, it stays where it is and the plan says so.
- "Relates to": moved with `addRelatesTo`; if GitHub refuses that mutation (older servers) the kept item gets one comment mentioning them instead. GitHub cross-references cannot be removed from the merged item, only added to the kept one.
- MCP: `merge_items` (write scope, needs a space, destructive). A dry run needs no confirm (it only reads); every step needs `confirm: true`. The space allow-list also checks `keepId` and `mergeIds`.
- The web and clone link helpers moved from app/src/lib/item/webLinks.ts to shared/src/webLinks.ts (the app file re-exports them) so the Worker uses the same marker format.
- Mock: app/src/lib/backlog/mock-merge.ts, installed from app/src/lib/item/mock.ts, uses the same planner.

## Tests added

- shared/test/merge.test.ts: planner (labels, assignees, type labels, links inside the merge dropped, parent note), merged body (headings, links block, idempotent), retargeted and removed clone markers, comment text, step numbering.
- worker/test/merge.test.ts (GitHub mock): dry run changes nothing; the whole flow step by step (body, REST labels and assignees, sub-issue moves with replaceParent, dependency moves, duplicate close with status, clone retarget, relates, summary comment, no step past the end); 403 for read access, 404 for an item outside the space, 400 for merging an item into itself, 403 without X-Boardapp; the subrequest budget for an item with 100 sub-items and 100 dependencies.
- worker/test/graphql-schema.test.ts: samples of every merge mutation validate against GitHub's schema; MergeRead and MergeBodies are in gql-docs.ts and are checked with the rest.
- worker/test/mcp/tools.test.ts: merge_items scope, space and destructive flag; preview without confirm makes no GitHub call; a dry run reads only; a restricted grant refuses a merged item from another space.
- app/test/bulk-merge.test.ts: the step runner (follows next, collects refused changes, stops on errors and on a step that does not advance) and the confirm dialog text.
- app/test/merge-mock.test.ts: the mock route with contract validation, end to end, plus read access and self-merge refusals.
- app/test/tour.test.ts: 6 cards with the required targets, auto-start rules (once, space page, width, webdriver opt-in), storage that throws, card placement.
- e2e/merge-tour.spec.ts: MT-1 merge from the list (pick, review, merge, check the mock state, one request per step), MT-2 merge from the backlog with Back, MT-2b no Merge for read access, MT-3 no tour in a test run and replay from the profile menu, MT-4 all six cards with Next, Back, spotlight position and shown once, MT-5 focus trap, shortcuts blocked, Escape skips, MT-6 no tour at 800 px and reduced motion.

## Checks run

- `pnpm -r typecheck`: 0 errors.
- `pnpm test`: shared 233, app 325, worker 413 tests, all passing.

## Not verified

- Playwright could not be run: every `npx playwright test` run (with E2E_PORT=4188) was refused by this session's permission settings, which needed an approval nobody could give. So e2e/merge-tour.spec.ts, the existing specs for the bulk bar, top bar and board, and the whole suite were not run. Please run `E2E_PORT=4188 npx playwright test e2e/merge-tour.spec.ts --reporter=line` and then the full suite before merging. Changes that touch existing screens are small: a `data-tour` attribute on the Create button, the tabs, FilterBar and board cards, a wrapper span around the profile menu, a "Take the tour" profile menu item and the Merge menu item.

## For the owner

- The tour's wording is our own and short; change it in app/src/lib/shell/tour.ts if you want other text.
- Merge does not copy custom Project fields, sprint, points, priority or comments of the merged items (the row did not ask for them); comments stay on the closed items, which the kept item's summary comment links to.
