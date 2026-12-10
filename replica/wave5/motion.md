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

(filled in at the end, below)
