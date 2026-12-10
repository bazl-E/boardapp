# Wave 5: motion pass

Owner's ask: every visible change of size, position or presence animates smoothly instead of jumping (sidebar
collapse, table folds and the rest).

## Shared rules

- Durations and curves come from the tokens in app/src/lib/styles/tokens.css: fast 120 ms, base 180 ms, slow 260 ms,
  `--ba-ease` for movement on screen, `--ba-ease-out` (and Svelte's `cubicOut`, the same family) for enter and exit.
  Large panels (sidebar, board column, side panels) use slow (260 ms); folds and rows use base (180 ms); fades of
  hover-revealed actions use fast (120 ms).
- CSS transitions for state toggles driven by a class or style (sidebar width, tab ink, meters); Svelte `transition:`
  helpers (app/src/lib/ui/motion.ts) for blocks that mount and unmount. Both retarget from the current value, so a
  second click mid-animation reverses smoothly. No keyframes on anything that can be triggered twice quickly.
- No motion on first page load or on initial data load: folds and row enter or leave only animate within 600 ms of the
  person's own pointer or key press (`motionMs` in motion.ts). Restored folds, data arriving and live updates from
  other people change instantly. CSS transitions never run on first render.
- prefers-reduced-motion: every duration token collapses to 1 ms (tokens.css) and the JS helpers return duration 0, so
  every change is instant.
- Nothing delays input: state changes at once, outroing blocks are inert, and nothing waits for an animation to end.
- The browser's scroll position is never animated.

## Opportunities (what, where, motion, duration)

| # | What | Where | Motion | Duration |
| --- | --- | --- | --- | --- |
| 1 | Left sidebar collapse and expand | routes/s/[key]/+layout.svelte | `width` transition on the aside (the main area is a flex sibling, so it follows each frame); labels fade out and in (opacity) instead of popping; icons keep the same x position in both states, so they do not jump | slow 260 ms, `--ba-ease` |
| 2 | Board column fold to a strip and back | routes/s/[key]/board/+page.svelte | width fold (`fold` axis x): the column keeps its width (no card reflow), a negative right margin pulls the next column in and a clip-path hides the folded part, with a fade; the strip does the same in reverse, both at once, so the row width blends | slow 260 ms |
| 3 | Swimlane fold | board page | height fold of the lane body | base 180 ms |
| 4 | Backlog sprint and Backlog section fold (the "To Do table") | routes/s/[key]/backlog/+page.svelte | height fold of goal, rows, empty note and Create | base 180 ms |
| 5 | Completed sprints disclosure | backlog page | height fold | base |
| 6 | Epic and version panels | backlog page | aside: width fold beside the content (height fold when stacked on phones); each section inside: height fold | slow / base |
| 7 | Backlog Insights panel | backlog page | height fold | base |
| 8 | Board Insights panel and Standup panel | board page | Insights: width fold (side panel); Standup: height fold | slow / base |
| 9 | Release (version) row expand | routes/s/[key]/releases/+page.svelte | height fold of the detail cell content | base |
| 10 | List groups | routes/s/[key]/list/+page.svelte | new: a fold chevron on each group header (session only); rows fade (table rows cannot fold height) | fast 120 ms |
| 11 | Card sub-task disclosure | lib/board/Card.svelte | height fold | base |
| 12 | Custom fields disclosure | lib/item/CustomFieldsPanel.svelte | height fold | base |
| 13 | Disclosure chevrons everywhere above | all fold buttons | one chevron rotating 0 to 90 degrees (transform) instead of swapping icons | fast 120 ms |
| 14 | `<details>` blocks (home page, connected apps) | app.css | `::details-content` block-size with `interpolate-size` (progressive: instant where unsupported) | base |
| 15 | Rows added, removed or reordered | backlog rows, board cards, list rows, toasts | existing `animate:flip` on board and backlog stays (drag lists, `flipDurationMs`); list rows get `animate:flip` gated to the person's input so sorting or moving rows slides; created rows fade in when created by the person | base 180 ms |
| 16 | Bulk bar appearing and leaving | lib/backlog/BulkBar.svelte | rise from the bottom edge (translateY 50% + opacity + scale .97), leaves the same way | base 180 ms |
| 17 | Bulk bar "More" menu | BulkBar | the shared pop-in (`motion-pop`) | popover 150 ms |
| 18 | Toasts | lib/shell/Toaster.svelte | rise in from the bottom edge, sink out the same edge; the stack slides up with `animate:flip` | base 180 ms |
| 19 | Tab underline moving between tabs | space tabs (layout), For you tabs, Filter popover tabs | one ink bar per tab list, moved with `transform: translateX() scaleX()` (no layout), placed without a transition on first render | slow 260 ms, `--ba-ease` |
| 20 | Progress bars and chart bars changing value | backlog insights, epic panel, releases, summary, list sub-task meters, bulk and merge progress, board insights, child table, reports bars | `width` transition on the fill (tiny leaf elements inside a clipped track; no other layout depends on them) | slow 260 ms |
| 21 | Chart bars (reports SVG) | lib/reports/BarChart.svelte and friends | see row status below | |
| 22 | Hover-revealed actions | card quick actions, column Create, list column menu and title pencil, attachment actions, web links | opacity fade instead of popping | fast 120 ms |
| 23 | Inline editors opening | backlog inline create, list inline create, board composer | the input fades in (gated) | fast 120 ms |
| 24 | Popovers without the shared enter motion | ItemPicker, PersonPicker, LabelPicker, QueryInput and SpacePicker dropdowns, FilterChip | add `motion-pop` (the existing 150 ms rise and fade) | popover 150 ms |
| 25 | Search dropdown | lib/shell/SearchBox.svelte | already uses `motion-pop` | done before |
| 26 | Mobile space drawer | space layout | slides in from the left edge and out the same way (translateX -100%) with the backdrop fading | slow 260 ms |

## Rejected (and why)

- Command palette and keyboard shortcut overlays: keyboard-initiated, used many times a day; they stay instant.
- Closing menus and popovers: closing stays instant (the existing rows 142 and 143 decision); the person's attention
  has moved on.
- Video player progress and the board minimap box: they track live values (playback, scroll); easing them would lag.
- Page content on route changes and lists on first load: the owner asked for no fly-in on open.
- Drag previews: svelte-dnd-action already animates them (`flipDurationMs`, drop animation), unchanged.

## For later: item panel and item modal (another worker owns these files)

Not touched here (app/src/lib/item/ItemView.svelte, ItemPanel.svelte and the item modal):

- Item panel opening and closing: slide in from the right edge (translateX 100% to 0 with `--ba-ease-out`, slow
  260 ms), out the same edge; the board beside it should not reflow per frame (overlay, or width fold like row 2).
- Item modal: the shared `motion-modal` scale 95 to 100 percent plus backdrop fade.
- ItemView disclosures (Details, child items, linked items, activity sections): height fold (`fold` from motion.ts) and
  the rotating chevron.
- ItemView hover actions (ItemView.svelte lines with `opacity-0 group-hover`): add `transition-opacity motion-fast`.
- Activity and Write or Preview tabs: the tab ink (`tabInk` action) from row 19.

## Row status

| # | Status | Notes |
| --- | --- | --- |
| 1 | done | `.sidebar-motion` (app.css). Width is a layout property; it is the one honest way to make the main area follow the sidebar each frame (a transform would leave a gap or overlap). The "Spaces" heading folds, labels and starred filters fade (120 ms); icons were re-padded (`px-2.5`) so they sit at the same x in both widths. |
| 2 | done | `fold` axis x on both the open column and the strip; both run at once and reverse mid-way. Cards inside never reflow (the column keeps its width; clip-path plus a negative margin do the folding). |
| 3 | done | lane body `transition:fold`; lane chevron rotates. |
| 4 | done | the section body (goal, rows, empty note, Create) is one `[data-section-body]` block that folds; chevron rotates. |
| 5 | done | |
| 6 | done | aside `fold` axis auto (x beside the backlog, y when stacked on phones); Epics and Versions sections fold. |
| 7 | done | |
| 8 | done | Insights wrapped in a `fold` axis auto block; Standup panel folds. |
| 9 | done | the row's cell content folds (a table row has no animatable height). |
| 10 | done | list groups did not fold before, so this adds a fold button on each group header (session only, not saved; owner: say if it should be remembered like board lanes). Rows fade (120 ms); `animate:flip` slides rows when sorting or ranking. |
| 11 | done | |
| 12 | done | (lib/item/CustomFieldsPanel.svelte is a disclosure inside the item view, not ItemView or ItemPanel themselves.) |
| 13 | done | `.chev` (app.css) on board lanes, backlog sections, completed sprints, releases, card sub-tasks, list groups. |
| 14 | done | progressive: Chrome 131+ animates, other browsers stay instant. |
| 15 | partly | Board and backlog keep their existing `animate:flip` and `flipDurationMs` (drag lists, unchanged). List rows gained `animate:flip` and a fade. Board cards and backlog rows that are created do not fade in: their wrappers are svelte-dnd-action items, and an enter transition there fights the library's own DOM handling during drags; left as is on purpose. |
| 16 | done | `transition:rise` (translateY 50 percent, opacity, scale .97), not gated, off with reduced motion. |
| 17 | done | |
| 18 | done | `transition:rise` plus `animate:flip` for the rest of the stack. |
| 19 | done | `tabInk` action: space tabs, For you tabs, Filter popover tabs. |
| 20 | done | `.meter` on the listed fills; CompleteSprintDialog's `transition-all` replaced by it. |
| 21 | partly | Reports bar chart (BarChart.svelte): rect `x` and `width` transition (CSS geometry properties, Chromium and Firefox) and the total label follows with a transform. Donut, burndown, time chart and list chart paths are not animated: interpolating an SVG path `d` needs JS per frame, and these are data the person is reading, so they redraw instantly. |
| 22 | done | `.reveal` on card quick actions, column Create, list column menu and title pencil, attachment actions, web link remove. ItemView's own hover actions are listed for later. |
| 23 | done | backlog inline create, list group create, board composer fade in (gated). |
| 24 | done | |
| 25 | done | (before this pass) |
| 26 | done | |

Also fixed while sweeping: the notification bell's "only unread" switch animated `left` with `transition-all`; it now
moves its knob with a transform. The filter bar's avatar buttons used `transition-all`; now `transition-transform`.

## How it works

- `app/src/lib/ui/motion.ts`: `fold` (height or width fold), `fadeQuick`, `rise` (toasts, bulk bar), `fromLeft` and
  `fadeAlways` (phone drawer), `tabInk` (sliding tab underline), `motionMs` and `pickDuration` (reduced motion and the
  input gate), `noteInput` and `forgetInput`.
- The input gate: a capture listener on `pointerdown` and `keydown` records the last input; gated motion only runs
  within 600 ms of it. `Root.svelte` forgets the input when the path changes (before and after navigation), so a page
  that opens, and whatever its data load or saved folds change, never animates.
- Svelte marks outroing elements inert, so a folding block cannot be clicked. Note for test writers: Playwright still
  finds an outroing element by role for up to 260 ms, so a locator that matches both the old and the new state (for
  example a regex that matches both "To Do ," and "To Do, collapsed") can see two elements during a fold; wait for
  the end state (`toHaveCount`) or use a locator that only matches one state.

## Tests

- app/test/motion.test.ts (unit): `pickDuration` (reduced motion, the input window, no input yet), `motionMs` with
  `noteInput` and `forgetInput` and a reduced-motion `matchMedia`, the token durations, `inkBox` (plain, scrolled and
  bordered tab lists).
- e2e/motion.spec.ts: with reduced motion, the sidebar collapses and expands to its exact widths at once with no
  running animation, a board column folds to a strip and back, and a backlog section folds and unfolds, all checked
  without waiting; without reduced motion, the sidebar has a 150 to 300 ms `width` transition (computed style) and
  ends at the right widths, a column fold and a backlog fold start Web Animations on the next frame, a second click
  reverses the column fold, and a backlog that just loaded has nothing running.

## For the owner to decide

- List group folds are new and not remembered between visits. Remember them per person (localStorage) like board
  lanes?
- Created board cards and backlog rows appear without a fade (row 15); this needs care with the drag library.

## Verification

- `pnpm -r typecheck`: 0 errors. `pnpm test`: shared 268, app 460, worker 431, all pass.
- `npx playwright test e2e/motion.spec.ts`: 6 passed. Whole suite once: 374 passed, 0 failed, 125 skipped (the
  visual screenshot specs, which only run with VISUAL=1). No existing spec needed changes.
