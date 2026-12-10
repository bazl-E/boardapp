# Wave 5, batch F: Settings, workflow diagram and Summary

Branch `wave5-f`, rows from `replica/live-recon-gap.md` section 1 (batch F in section 3).

## Rows

| Row | What | Status | Notes |
|---|---|---|---|
| 42 | Workflow diagram | done | `app/src/lib/settings/WorkflowDiagram.svelte` and `workflowDiagram.ts` (pure layout and geometry). Statuses are nodes in one column per category (to do, in progress, done). Allowed moves are arrows, bent when two statuses link both ways or when an arrow would cross a node in the same column. Global targets and from-any moves (and every move in a free workflow) are dashed arrows from an "Any status" node. Shown above the grid on the Workflow settings page for the chosen scope (space or work type). Editing stays in the grid. |
| 46 | Diagram zoom / pan / fit / keyboard move | done (no minimap) | Zoom buttons and Ctrl/Cmd + wheel (around the pointer), pan by dragging the background, Fit to screen, drag a node, or focus it and use the arrow keys (Shift for 50 px). Positions are saved with the workflow (`workflow.positions`, integers by status id) when an admin saves; "Arrange automatically" clears them. The row's title says minimap but its "missing" column does not; the board already has one (batch A). I left it out here. |
| 133 | Summary tiles | done | New Summary tab (`app/src/routes/s/[key]/summary`). Tiles: done, updated and created in the last 7 days, and open items due in the next 7 days (overdue ones count too), from the loaded items. |
| 134 | Status overview donut | done | `app/src/lib/reports/Donut.svelte`, items per status category, inside the reports `ChartCard` (with its table view). |
| 135 | Recent activity | done | From the report history (`loadHistory`, the same session cache the Reports tab uses): created, status changes, closed, reopened, assigned and unassigned events of the last 14 days, newest 15. |
| 136 | Priority / types / workload | done | Priority bars (reports `BarChart`), share per work type and per assignee (reports `workload` aggregate). |
| 195 | Epic progress | done | Done of total children per epic-level type: from the loaded children, else GitHub's sub-issue summary. |
| 137 | Work type icons | done | 16 icons of our own (the five standard shapes plus bolt, star, flag, shield, wrench, book, beaker, speech bubble, target, heart, gem). Picked per work type on the Fields settings page (admins), stored in `typeIcons`. `TypeIcon` reads the open space's choice through `app/src/lib/ui/typeIcons.svelte.ts`, which the space layout fills, so cards, rows and pickers follow without new props. |
| 138 | Field layout rules | done, create dialog wiring left | Per work type in the Field layout section: Required (description, assignee, labels, parent, sprint, story points, priority, due date, components: the fields the create dialog can set), Hide when empty, and Main column (shown in a "Fields" section under the description). Stored in `fieldLayouts[type].required / hideEmpty / main`. Enforced by the Worker on `POST /spaces/:sid/items` (400 `required_fields`, before any GitHub write; the default priority and component lead count as given) and in the shared transition check (`checkMove`, 409 `required_fields`). The item view marks required fields with an asterisk and lists the empty ones at the top of Details. **`CreateDialog.svelte` is not touched** (another worker owns it): `missingRequiredFields(config, type, values)` in `shared/src/fieldRules.ts` takes the dialog's POST body and is ready to call there after both batches merge. Until then the dialog shows the server's error text. |
| 139 | Custom field kinds | done | Paragraph, checkbox, URL, people, labels (optional allowed list), formula, dependent dropdown and time stamp. Each is a GitHub TEXT field (formula: NUMBER, never written), with `fieldKinds[fieldId] = { k, f?, o?, l? }` in the config. Created and edited on the Fields page; kind settings are admin only on the server. The Worker and the mock check every value (`parseKindValue`: http/https URLs, GitHub logins, the tree for dependent dropdowns, ISO times, 1000 characters at most). Formulas are `{Field} * 2 + ...` over NUMBER fields and story points, parsed without eval, computed in the browser, read only. The item view has an editor per kind. MCP tool descriptions name the new kinds. |

## Decisions I made (please confirm)

- **Required fields and moves.** Required fields block moves into a *done* status only, not every move. Blocking all moves would freeze older items the moment a field became required. The server cannot see the description on a move (the item read has no body), so a required description is checked on create and shown in the item view, but does not block moves.
- **Summary placement.** Summary is first in the tab bar unless a space's saved tab order already names it, and it can be hidden like the other tabs. The space still opens on the board (or its chosen default tab).
- **Text limits.** Text kinds are capped at 1000 characters (the API already caps custom values at 1024).
- **Clearing settings.** Clearing type icons or the last field layout now sends an empty map, because a JSON patch drops `undefined`. The old "Use the default layout" for the only layout did not clear it before.

## Changed existing behavior and tests

- `app/test/space-settings.test.ts`, `app/test/nav-wave5.test.ts`: visible tabs now start with `summary`.
- `app/test/field-layout.test.ts`: `arrangeFields` also returns `main`.
- `e2e/space-round3.spec.ts` SP3-D1: the saved tab order starts with `summary`.
- Create field: the type list is now Short text, Paragraph, Number, Date, Time stamp, Single select, Dependent dropdown, Checkbox, URL, People, Labels and Formula ("Text" became "Short text").

## Tests added

- `shared/test/field-kinds.test.ts`: value parsing per kind, lists and cascades, formula parser, references, inputs, config entries, schema round trip.
- `shared/test/field-rules.test.ts`: required fields on create and on items, messages, `checkMove` with required fields, `cleanRules`.
- `worker/test/field-kinds.test.ts`: kinds in the field list, formula field creation (NUMBER plus config), bad formula refused before any write, admin only, tree edit and delete cleanup, value checks, create refused (400) and allowed, done move refused (409) and other moves allowed.
- `app/test/field-kinds-ui.test.ts` (layout rules in the item view, tree text, time stamp input, icon choice), `app/test/workflow-diagram.test.ts` (layout, arrows, geometry, fit, zoom, keyboard moves), `app/test/summary.test.ts` (tiles, breakdowns, donut arcs, epic progress, activity), `app/test/field-kinds-mock.test.ts` (the mock's kinds and required checks).
- `e2e/settings-wave5.spec.ts`: diagram nodes and arrows, zoom, fit, arrow-key move saved; type icon pick shows on cards and clears; Required blocks create, shows in the item and blocks a done move; main column and hide when empty; all eight kinds created and edited in the item, bad formula refused.
- `e2e/summary.spec.ts`: Summary is the first tab and the space still opens on the board; tiles, donut, activity, priority, types, workload, epic progress; the created tile counts a new item; fits 375 px.

## Test runs

- `pnpm -r typecheck`: 0 errors.
- `pnpm test`: shared 263, app 375, worker 418, all passing.
- **Playwright: not run.** In this session every Playwright command (`E2E_PORT=4187 npx playwright test ...`, through pnpm or node too) was refused as needing approval that a non-interactive session cannot give. I did not work around it. The two new specs and the SP3-D1 change are checked by reading them against the code (two bugs found and fixed that way), and the app unit tests drive the mock routes the specs use. Before merging, please run `E2E_PORT=4187 npx playwright test e2e/settings-wave5.spec.ts e2e/summary.spec.ts e2e/space-round3.spec.ts e2e/item-round4.spec.ts e2e/item-round3.spec.ts e2e/toolbar.spec.ts e2e/a11y.spec.ts --reporter=line`, then the full suite.

## For the owner

- Wire `missingRequiredFields` into `CreateDialog.svelte` after batch C merges: show the missing fields next to their inputs and keep Create disabled until they are filled.
- Formulas only read NUMBER fields and story points (no functions, no formulas of formulas). Say if you want more.
- People fields take any GitHub login on the server. The item view only offers space members.
