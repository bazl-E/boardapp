# Components

Every component from the Components table in `recon.md`, plus the ones the screens need that the table missed (marked **added**). Class names refer to `tailwind.md`; colour names are token roles from `tokens.json`. Behaviour comes from Bits UI wherever it has a primitive (menus, dialogs, selects, popovers, tooltips, tabs, checkboxes, toggles, date pickers); we style it, we do not rebuild it.

Interface icons are Lucide (ISC licence), 16px with a 1.75px stroke in dense UI, 20px in the top bar. Work-type and priority icons are our own (specified below); no Atlassian icon, illustration or wording is used.

## Shared rules

These apply to every component, so the blocks below only list what differs.

- **Focus.** Every interactive element shows `:focus-visible` as a 2px `focus` outline with a 2px offset (`focus-ring`). Inside dense containers (cards, rows, table cells, menu items) the offset is -2px (`focus-ring-inset`) so the ring is not clipped. Mouse clicks do not show the ring.
- **Disabled.** `text-disabled` on the normal background, no hover, `cursor: not-allowed`, and `aria-disabled="true"` instead of the `disabled` attribute when the control should still be focusable to explain why (a tooltip such as "Only space admins can change columns"). WCAG exempts inactive controls from contrast, so `text-disabled` has no pair.
- **Loading.** Controls keep their size while loading; text is kept for screen readers (`aria-busy="true"`), and a 16px spinner replaces the leading icon.
- **Error.** `danger-text` message under the control, linked with `aria-describedby`, the control's border turns `danger`, and `aria-invalid="true"`.
- **Read-only users** (GitHub read access) see the same components with edit affordances hidden, not disabled, except where hiding would be confusing (the Create button stays, disabled, with a tooltip).
- **Hit targets.** At least 24 by 24px on desktop (WCAG 2.5.8), 40 by 40px on touch layouts.
- **Copy.** All wording below is ours. Sentence case everywhere, no exclamation marks, no em-dashes.

## Size scale

| size | height | text | icon | horizontal padding | used for |
| --- | --- | --- | --- | --- | --- |
| sm | 28px | `text-sm` 13px | 16px | 8px | toolbars, filter bar, table cells, inline actions |
| md | 32px | `text-base` 14px | 16px | 12px | default for buttons, inputs, selects |
| lg | 40px | `text-base` 14px | 20px | 16px | sign-in, dialogs on touch layouts, empty-state actions |

---

## Actions

### Button

```
variants  primary, secondary, subtle, danger, link
sizes     sm 28px, md 32px (default), lg 40px; optional leading/trailing icon; full-width on phone dialogs
states    default, hover, active (pressed), focus-visible, disabled, loading
tokens    primary: bg accent, hover accent-hover, active accent-pressed, text on-accent
          secondary: bg btn-secondary, hover btn-secondary-hover, text fg
          subtle: transparent, hover bg hover, active bg selected, text fg
          danger: bg danger, hover danger-hover, text on-danger
          link: transparent, text link, underline on hover and focus
          radius sm, font base/500, motion-fast transition-colors
a11y      real <button> (or <a> when it navigates); loading sets aria-busy and keeps the label in
          the accessible name; icon-only buttons are IconButton, never Button without text
used on   all screens
```

Only one primary button per view region (the dialog footer, the page header). "Create" in the top bar is primary.

### IconButton

```
variants  ghost (default), with tooltip, toggle (aria-pressed), with count badge
sizes     sm 28px, md 32px, lg 40px (touch); icon 16 / 16 / 20px
states    default, hover (bg hover), active (bg selected), pressed toggle (bg selected, icon accent-text),
          focus-visible, disabled
tokens    icon muted, hover icon fg, radius sm
a11y      aria-label is required and matches the tooltip; the tooltip appears on hover and on focus
          after 500ms; toggles expose aria-pressed
used on   all screens
```

### ContextMenu ("more" menu)

```
variants  card, row, sprint, column, comment, filter; trigger is an IconButton with Lucide Ellipsis
sizes     menu min-width 200px, max-width 320px; items 32px (40px on touch)
states    closed, open, item hover / highlighted (bg hover), item disabled, destructive item (text danger-text),
          submenu open, loading (spinner row while permissions load)
tokens    bg raised, shadow-overlay, radius md, border line, separators line, z-dropdown
a11y      Bits UI DropdownMenu: role=menu, arrow keys move, Home/End, typeahead, Enter/Space selects,
          Esc closes and returns focus to the trigger; also opens with Shift+F10 or the context-menu key
          on a focused card or row; right-click opens it at the pointer
used on   S05, S06, S07, S13, S16, S18, S20, S21
```

Card menu items (our wording): "Move to top", "Move to bottom", "Add flag" / "Remove flag", "Copy link", "Copy key", "Change parent", "Move to sprint", "Delete". Destructive items sit last after a separator.

### BulkToolbar (**added**)

```
variants  backlog, list, search results
sizes     48px bar, sticky at the bottom of the list region (phone: full width)
states    hidden (0 selected), visible with count, working (progress text, actions disabled), partial failure
tokens    bg inverse-bg, text inverse-text, actions as subtle buttons in inverse-text, radius md, shadow-overlay
a11y      role=toolbar with aria-label "Bulk actions"; the count is in a polite live region
          ("3 items selected"); Esc clears the selection
used on   S06, S16, S17, S19
```

Text: "3 selected", actions "Move to sprint", "Edit fields", "Clear".

---

## Navigation and shell

### TopNav

```
variants  signed in (only)
sizes     56px tall (h-topbar), full width, sticky
states    default, a menu open, search focused (expands to 480px), offline (Banner below), phone (collapsed)
contents  left: sidebar toggle (phone/tablet), product mark (ours, from replica-brand), "Spaces" menu,
          "Filters" menu; centre: search input (Lucide Search, placeholder "Search work"); right:
          "Create" primary button (Lucide Plus), notifications IconButton (Lucide Bell, badge), help
          IconButton (Lucide CircleHelp), avatar menu
tokens    bg canvas, bottom border line, z-topbar
a11y      <header> with a <nav aria-label="Main">; skip link "Skip to content" is the first tab stop;
          "/" focuses search, "c" opens Create (KeyboardShortcuts)
used on   all signed-in screens (S02 to S25)
```

### SpaceSidebar

```
variants  expanded 240px, collapsed 56px (icons only), overlay (tablet and phone: slides over content)
states    default, item hover (bg hover), active item (bg selected, text link, 3px accent bar on the left
          edge), focus-visible (inset), collapsed tooltips, loading (skeleton rows)
contents  space switcher (space avatar, name, key), then "Board", "Backlog", "List", "Releases",
          "Components", "Settings"; Lucide icons KanbanSquare, Rows3, Table2, Package, Puzzle, Settings;
          collapse IconButton (Lucide PanelLeftClose / PanelLeftOpen) at the bottom
tokens    bg surface, right border line, item height 32px, radius sm, z-sidebar
a11y      <nav aria-label="Space">; the active link has aria-current="page"; collapse button exposes
          aria-expanded; "[" toggles collapse; collapsed items keep their text for screen readers and
          show it as a tooltip
used on   S05 to S23
```

### Breadcrumb (**added**)

```
variants  page header (space > board), item parent chain (epic > story > subtask)
states    default, link hover (underline), truncated middle items (ellipsis menu), loading
tokens    text muted, links link, separator Lucide ChevronRight in muted, text-sm
a11y      <nav aria-label="Breadcrumb"> with an ordered list; the last item has aria-current="page"
used on   S05, S06, S13, S16
```

### Tabs

```
variants  underline (only)
sizes     36px tab height, text-base/500
states    default (text muted), hover (text fg), active (text fg, 2px accent underline), focus-visible,
          disabled, with count ("Comments 4")
tokens    underline accent, track border-bottom line
a11y      Bits UI Tabs: role=tablist, arrow keys move between tabs, automatic activation; panels are
          role=tabpanel labelled by their tab
used on   S09, S13 (All, Comments, History), S23, S25
```

### SegmentedControl (**added**)

```
variants  two or three options (Basic / Query on S17; Board settings sub-views; theme Light / Dark / System)
sizes     sm 28px, md 32px
states    default, selected (bg raised, shadow-raised, text fg), unselected (text muted), focus-visible, disabled
tokens    track bg btn-secondary, radius sm
a11y      radio group semantics (role=radiogroup), arrow keys change the selection
used on   S09, S17, S25
```

### StepIndicator (**added**)

```
variants  horizontal (desktop), compact "Step 2 of 3" text (phone)
states    done (success, Lucide Check), current (accent ring, text fg), upcoming (line-strong ring, text muted), failed (danger)
tokens    connector line, labels text-sm
a11y      ordered list; the current step has aria-current="step"
used on   S03, S04
```

---

## Work data atoms

### WorkTypeIcon

Our own five shapes. Shape carries the meaning as much as colour does, so the icons stay apart for colour-blind users and in grayscale. All are drawn on a 16 by 16 grid, 1px inset, and scale to 12, 16, 20 and 24px.

| type | outer shape (fill) | inner glyph (`on-type`) | colour role |
| --- | --- | --- | --- |
| epic | hexagon, flat top and bottom | three short horizontal bars stacked, 1.5px, the middle one longest | `type-epic` |
| story | rounded square, radius 3 | two text lines, the top one full width, the second 60% | `type-story` |
| task | circle | a short tick, 1.75px round caps | `type-task` |
| bug | diamond (square turned 45 degrees, radius 2) | a vertical bar with a dot below it | `type-bug` |
| subtask | rounded square, radius 3, **outline only** (1.5px stroke, no fill) | a small L-shaped hook (indent mark) in the same colour | `type-subtask` |
| custom | rounded square, radius 3 | the first letter of the type name, 9px semibold | GitHub issue type colour mapped to the nearest role (purple to epic, green to story, blue to task, red or orange to bug, anything else to subtask) |

```
sizes     12px (dense table), 16px (cards, rows, menus: default), 20px (panel header), 24px (create type picker)
tokens    fills type-*, glyph on-type; all fills pass 3:1 against canvas, surface, raised, hover, selected
          and flagged-bg in both themes (contrast.py "ui" pairs)
a11y      role="img" with aria-label set to the type name when it stands alone; aria-hidden="true" when the
          type name is written next to it; a tooltip with the name on cards and rows
used on   cards, backlog rows, list rows, S12, S13, S15, search results, filter menus
```

### PriorityIcon

Our own signal-bar design: up to four bars of rising height (4, 7, 10, 13px tall, 2.5px wide, 1.5px apart, radius 1) on a 16px grid. The number of filled bars is the priority, so it reads without colour; unfilled bars are drawn in `priority-track` (decorative).

| priority | filled bars | colour role | extra mark |
| --- | --- | --- | --- |
| highest | 4 of 4 | `priority-highest` | none |
| high | 3 of 4 | `priority-high` | none |
| medium | 2 of 4 | `priority-medium` | none |
| low | 1 of 4 | `priority-low` | none |
| lowest | 0 bars; a single flat 8 by 2px line on the baseline instead | `priority-lowest` | none |
| none | no icon on cards; "No priority" text in the detail panel | | |
| custom | a priority added in S23 picks a colour role from the five above and a bar count from 0 to 4 | chosen role | |

```
sizes     12, 16 (default), 20px
tokens    fills priority-*, track priority-track; every fill passes 3:1 on canvas, surface, raised, hover,
          selected and flagged-bg in both themes
a11y      role="img", aria-label "Priority: High"; aria-hidden next to visible text; tooltip on cards and rows
used on   cards, backlog rows, list rows, S13, filter menus
```

### StatusLozenge

```
variants  todo, in progress, done (by status category; the status's own name is the text)
          static (span) or interactive (button that opens the transition menu)
sizes     sm 20px (cards, rows, tables), md 28px (interactive, in S13 next to the title)
shape     sentence-case name in text-xs/600 (md: text-sm/600), px 6px, radius xs, plus a 8px category
          mark before the text: todo a hollow circle, in progress a half-filled circle, done a filled
          circle with a tick; the mark makes the category readable without colour
states    default, hover (interactive: an inset 1px border in the lozenge's own text colour), open (Lucide ChevronDown turns), focus-visible, loading (spinner replaces the chevron while
          the move saves), error (reverts and a Toast explains), disabled (read-only user: static variant)
tokens    todo: bg status-todo-bg, text status-todo-text
          in progress: bg status-progress-bg, text status-progress-text
          done: bg status-done-bg, text status-done-text
a11y      static: plain text, the category mark is aria-hidden; interactive: <button aria-haspopup="menu">
          labelled "Status: In review, change status"; the transition menu lists allowed moves only, with
          "Not allowed from this status" items hidden, not disabled
used on   S05 (card optional field), S06, S08, S13, S16, S17, S22
```

### LabelChip (**added**)

GitHub label colours are any hex the user picked, so the chip derives its colours from the label and the theme, and never puts text directly on the raw colour.

```
variants  tinted (default), solid (opt-in card colour rule), removable (with Lucide X), creatable ("Create label: …" in pickers)
sizes     20px tall (cards, rows), 24px (S13, pickers); text-xs/500; px 6px; radius xs; max-width 160px with ellipsis
states    default, hover (removable: the X turns fg), focus-visible on the remove button, invalid colour (fallback tokens)
tokens    text fg (tinted) or black/white (solid), surface-raised as the mix base, label-bg / label-text fallback
a11y      the label name is the text; the colour dot is aria-hidden; remove button aria-label "Remove label bug";
          the colour never carries meaning alone
used on   S05, S06, S13, S16, S17, S19, S23
```

**Formula (tinted, default, both themes).** `H` is GitHub's `color` field with `#` added.

```css
.label-chip {
  --label: #d73a4a;                                                          /* set inline from GitHub */
  background: color-mix(in srgb, var(--label) 20%, var(--ba-surface-raised));
  border: 1px solid color-mix(in srgb, var(--label) 50%, var(--ba-surface-raised));
  color: var(--ba-text);
}
.label-chip::before {                                                        /* 8px identity dot */
  background: var(--label);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ba-text) 25%, transparent);
}
```

1. Background = 20% of `H` mixed into `surface-raised` (sRGB channel mix: `bg = 0.2 * H + 0.8 * raised`). Because the label colour is diluted into the theme surface, the background always stays light in the light theme and dark in the dark theme.
2. Text = the theme's `text` token. Checked over every colour in a 16-step sweep of the whole RGB cube: worst case 10.86:1 in light (when `H` is black) and 6.52:1 in dark (when `H` is white). So the formula passes AA for any hex, with no runtime check.
3. Border = 50% of `H` mixed into `surface-raised`: it gives the chip its hue edge. It is decorative (the text carries the meaning), so it has no contrast requirement.
4. Dot = the raw label colour with a faint inset ring, so a white label still shows a dot in light mode and a black one in dark mode.
5. If `color` is missing or not six hex digits, use `label-bg` and `label-text` and no dot.

**Formula (solid, opt-in).** For a card colour rule that wants the raw GitHub colour: background `H`; text is pure black `#000000` when the WCAG relative luminance of `H` is above 0.179, otherwise pure white `#ffffff` (0.179 is where both give the same ratio; the worst case is 4.58:1, which passes AA). Border: `color-mix(in srgb, H 70%, black)` in light and `color-mix(in srgb, H 70%, white)` in dark, so a chip the same colour as the page still has an edge. This is computed once per label in `shared/` (pure function, unit tested), not per render.

Labels with the `component:` prefix and the `flagged` label are not shown as chips; they appear as the Components field and the flag.

### Avatar / AvatarGroup

```
variants  image (GitHub avatar_url), initials fallback, unassigned (dashed circle with Lucide User), group with "+3" overflow
sizes     xs 16px, sm 20px (cards), md 24px (rows, filter bar), lg 32px (S13 fields, comments), xl 48px (profile)
states    default, hover (filter: lifts 2px, motion-fast), selected as filter (2px accent ring with a 2px canvas
          gap), focus-visible, loading (skeleton circle), broken image (falls back to initials)
tokens    radius pill; fallback bg avatar-bg, text avatar-text; overflow chip bg btn-secondary text fg;
          unassigned border line-strong dashed, icon muted
a11y      img alt = display name or login; in a group, each avatar is labelled and the overflow button says
          "3 more people"; decorative when the name is printed next to it (alt="")
used on   S05, S06, S13, S16, S17, S24, TopNav
```

### FlagIndicator (**added**)

```
variants  card (left edge + icon), row (icon only), panel banner ("Flagged" with the flag comment)
tokens    card bg flagged-bg, 3px left edge flagged-edge, Lucide Flag filled in flagged-icon
a11y      the icon has aria-label "Flagged"; the card's accessible description includes "flagged"
used on   S05, S06, S07, S13, S16
```

### Kbd (**added**)

```
tokens    font mono text-xs, bg btn-secondary, border line, bottom border line-strong, radius xs, px 4px
a11y      <kbd>; shortcut hints are also exposed in aria-keyshortcuts on the control they belong to
used on   KeyboardShortcuts dialog, tooltips, menus
```

---

## Board

### Card

```
variants  compact (default), with extra fields (up to 3 chosen in S09), flagged, coloured edge (3px left edge from a
          card colour rule: type, priority, assignee or query; the colour is a token role or the label solid formula)
size      width = column width minus 16px (256px); padding 8px; gap 6px; min-height 64px
content   row 1: title, text-sm/500, max 2 lines with ellipsis (full title in the accessible name and on hover)
          row 2: label chips (max 2, then "+2"), wraps to one line only
          row 3: WorkTypeIcon, key (font mono text-xs muted, struck through if resolved), spacer,
                 estimate badge (text-xs tabular-nums, bg btn-secondary, radius pill, min-width 20px),
                 PriorityIcon, Avatar sm
          optional: due date (Lucide CalendarClock, danger-text when overdue), days in column dots,
                    child progress ("2/5" with Lucide ListChecks)
states    default (bg raised, shadow-raised, radius sm), hover (bg hover on light, border line on dark),
          focus-visible (inset ring), selected (bg selected, 1px accent border), dragging (shadow-drag,
          rotate 1.5deg, 0.96 opacity on the source placeholder which becomes a dashed drop preview),
          drop preview (dashed 1px line-strong outline at the target slot, bg selected at 50%),
          updated-live flash (bg live-flash fading to raised over 1200ms; none under reduced motion,
          where a 2px info-text dot shows for 5s instead), saving (key replaced by a 12px spinner),
          error (reverts to the old column with a Toast), read-only (no drag handle cursor),
          flagged (bg flagged-bg, left edge flagged-edge, Flag icon before the key)
tokens    raised, hover, selected, flagged-bg, flagged-edge, line-strong, live-flash, shadow-raised, shadow-drag
a11y      the whole card is one <a href> to the item (opens the SidePanel; Cmd/Ctrl+click opens the full page);
          inner controls are not tab stops (the avatar and labels are text); accessible name:
          "BA-142 Fix login redirect, Bug, High priority, assigned to Ana, 3 points, flagged";
          keyboard move with svelte-dnd-action: Space or Enter picks up, arrow keys move between slots and
          columns, Space drops, Esc cancels; every step is announced in an assertive live region
          ("Moved BA-142 to In review, position 2 of 5"); "." opens the ContextMenu
used on   S05, S07
```

### BoardColumn with WIP header

```
variants  single status, multi-status (shows a DropZone per status while dragging), collapsed (40px wide,
          vertical name), with WIP limits (min, max, or both)
size      272px wide (w-column), 8px gap between columns, full board height, cards scroll inside the column
          (the header is sticky); padding 8px; radius md
header    40px: column name text-xs/600 in sentence case, muted, count "4" in tabular-nums,
          WIP text "max 5" or "min 2 · max 5" in muted; collapse IconButton and ContextMenu on hover/focus
states    default (bg sunken), drop target while dragging (2px dashed drop-border outline, bg drop-bg),
          over max (header bg wip-over-bg, text wip-over-text, Lucide TriangleAlert icon, text "6 of max 5"),
          under min (header bg wip-under-bg, text wip-under-text, Lucide ArrowDownToLine icon, text "1 of min 2"),
          collapsed, empty (a dashed 72px slot with "Drop work here" in muted), loading (3 card skeletons),
          read-only (no drop)
tokens    sunken, wip-over-bg/text, wip-under-bg/text, drop-bg, drop-border, radius md
a11y      each column is a <section aria-labelledby> with the header as heading (h2); the WIP state is in the
          heading text, not only the colour ("In progress, 6 items, over the limit of 5"); counts update in
          a polite live region
used on   S05
```

### DropZone (per-status) (**added**)

```
variants  one zone per status inside a multi-status column, shown only while a card is dragged
size      stacked to fill the column; each zone at least 64px tall; status name centred
states    idle (bg sunken, dashed 1px line border, StatusLozenge of that status), hover target (bg drop-bg,
          2px dashed drop-border, name in link), not allowed by the workflow (bg sunken at 60%, Lucide Ban
          icon, text "Not allowed from Done", no drop), saving (spinner)
tokens    sunken, drop-bg, drop-border, line, link
a11y      during a keyboard drag, arrow keys step through zones as if they were slots and the live region
          names the status ("Over Ready for testing"); a blocked zone is announced as "not allowed"
used on   S05, S08 (when previewing a mapping)
```

### Swimlane

```
variants  by assignee (avatar + name), by epic (WorkTypeIcon epic + key + title), by query (custom name),
          "Everything else" lane at the bottom (our wording: "No lane")
size      header 36px, full board width, sticky to the left edge while scrolling horizontally
states    expanded, collapsed (Lucide ChevronRight), empty lane (hidden unless "Show empty lanes"), drop target
tokens    header bg canvas, bottom border line, count muted
a11y      header is a <button aria-expanded> inside an h3; collapsed lanes remove their cards from the tab order
used on   S05
```

### FilterBar

```
variants  board (search, AssigneeFilter, custom filter buttons, FilterMenu, "Clear"), backlog (same plus epic and
          version panel toggles), list (search, FilterMenu, column chooser)
sizes     sm controls (28px), bar height 48px, wraps to two rows on tablet, collapses to a "Filters (3)" button on phone
states    no filters, active filters (button shows a count badge, bg selected, text link), clear visible only when
          something is active, saving a filter, too many custom filters (the extra ones move into a "More" menu)
tokens    canvas, selected, link, line
a11y      role=search for the text field (label "Search this board"); custom filters are toggle buttons with
          aria-pressed; result count in a polite live region ("Showing 12 of 48 items")
used on   S05, S06, S07, S16
```

### AssigneeFilter (**added**)

```
variants  avatar row (up to 6 visible, then "+n" opens a searchable list), includes "Unassigned"
sizes     md avatars 24px overlapping by 4px; on hover the row spreads apart (motion-fast)
states    none selected, some selected (2px accent ring, selected avatars move to the front), hover, focus-visible,
          loading (3 skeleton circles), only one person in the space (hidden)
tokens    focus/accent ring, canvas gap ring, btn-secondary for the overflow chip
a11y      a group (role=group, aria-label "Filter by assignee") of toggle buttons with aria-pressed and the person's
          name as label; arrow keys move between avatars (roving tabindex)
used on   S05, S06, S16
```

### FilterMenu (field pickers) (**added**)

One "Filter" button opens a two-level menu: left a list of fields, right the picker for the chosen field. All filters run in the browser over loaded items.

| field | picker | options shown as |
| --- | --- | --- |
| Work type | checkbox list | WorkTypeIcon + name |
| Label | searchable checkbox list | LabelChip |
| Priority | checkbox list | PriorityIcon + name |
| Epic | searchable checkbox list, "No epic" first | epic icon + key + title |
| Status | checkbox list grouped by category | StatusLozenge |
| Component | searchable checkbox list, "No component" | name |
| Version | checkbox list: unreleased first, released collapsed, "No version" | name + release date |
| Sprint | checkbox list (active, future); backlog view only | name + dates |
| Flagged | radio: "Any", "Flagged only", "Not flagged" | text |
| Due date | radio: "Overdue", "Due this week", "Due in the next 14 days", "No due date", "Custom range" (DatePicker range) | text |

```
sizes     popover 520px wide (220px field list + 300px picker), max-height 420px; phone: full-screen sheet with
          the field list first and the picker as a second step with a back button
states    closed, open, field with active values (count badge in the field list), searching, no matches
          ("Nothing matches 'xyz'"), loading values, error loading ("Could not load labels. Try again" with a retry
          link button), applied (FilterBar button shows the total count), "Clear all" in the footer
tokens    raised, shadow-overlay, radius md, field list bg surface, active field bg selected, counts badge
a11y      Bits UI Popover with a listbox per picker (aria-multiselectable for checkbox lists); left/right arrows
          move between the field list and the picker; type to search; Esc closes; the trigger reads
          "Filter, 3 active"
used on   S05, S06, S07, S16
```

---

## Backlog

### SprintContainer

```
variants  active (accent left edge 3px, "Active" StatusLozenge style chip in progress colours), future, closed (read-only, shown when a past sprint is opened)
header    48px row: collapse chevron, sprint name text-md, dates text-sm muted ("9 Dec to 23 Dec"), item count,
          estimate totals by category as three small pills (todo / in progress / done colours, tabular-nums),
          right side: "Start sprint" (secondary; primary for the first future sprint when none is active) or
          "Complete sprint", ContextMenu ("Edit sprint", "Delete sprint")
body      BacklogRows; footer row "+ Add item" (InlineCreate)
states    expanded, collapsed (header only), empty ("Drag items here, or add one below" in a dashed 64px slot),
          drop target (2px dashed drop-border around the body, bg drop-bg), over-full (estimate total above the
          previous sprint's completed total: total pill in warning-text on warning-subtle with a tooltip),
          starting / completing (buttons loading), loading (row skeletons), error
tokens    surface for the header, canvas body, line borders, radius md
a11y      a <section> with the sprint name as h2; the collapse control is a button with aria-expanded; the goal,
          when set, is read after the name; drag and drop as BacklogRow
used on   S06
```

### BacklogRow

```
variants  with checkbox, with inline estimate, child row (indented 24px under its parent when grouped), done (resolved: muted, key struck through)
size      40px (h-row), padding x 8px, items centred, gap 8px
content   drag handle (Lucide GripVertical, visible on hover/focus), Checkbox, WorkTypeIcon, key (mono xs muted),
          title (text-base, one line, ellipsis), epic chip (LabelChip style using the epic's type-epic tint),
          label chips (max 2), StatusLozenge sm, estimate (InlineEdit number, 40px), PriorityIcon, Avatar md
states    default (bg canvas, bottom border line), hover (bg hover), selected (bg selected), focus-visible (inset),
          dragging (shadow-drag, bg raised; several selected rows drag as a stack with a count badge),
          drop preview (2px accent line between rows), editing estimate, saving, error, flagged (Flag icon, row
          bg flagged-bg), updated-live flash
tokens    canvas, hover, selected, line, flagged-bg, live-flash, shadow-drag
a11y      a list (role=list) of rows, not a listbox; each row has one tab stop (the title link)
          with J/K to move focus, X to toggle selection, Shift+click and Shift+J/K to extend, Enter opens the
          SidePanel; keyboard drag as Card; virtualised rows keep aria-setsize and aria-posinset
used on   S06, S07
```

### InlineCreate (**added**)

```
variants  backlog/sprint footer row, board column footer, child items list in S13
states    collapsed ("+ Add item" subtle button), editing (type picker + title input, Enter saves and stays open
          for the next one, Esc closes), saving (row shows a spinner, input disabled), error (row stays with the text
          and a retry button)
tokens    canvas, line-strong input border, focus ring
a11y      the input is labelled "New item title"; after save a polite live region says "Created BA-150"
used on   S05, S06, S07, S13
```

### Side panels in the backlog (Epic panel, Version panel) (**added**)

```
variants  epic, version; 280px column to the left of the list, toggled from the FilterBar
states    open, closed, item selected as filter (bg selected), empty ("No epics in this space yet" + "Create epic"),
          loading, drop target (drag rows onto an epic to set the parent)
tokens    surface, selected, line
a11y      complementary landmark (<aside aria-label="Epics">); items are toggle buttons
used on   S06, S07
```

---

## Work item

### SidePanel

```
variants  work item (only); docked right
size      40% of the viewport, min 480px, max 960px (w-panel); full width below 768px (becomes a full-screen sheet)
contents  header 48px: breadcrumb (parent chain), key with copy IconButton (Lucide Link), watch toggle (Lucide Eye),
          "Open as page" (Lucide Maximize2), ContextMenu, close (Lucide X)
          body: title (InlineEdit, text-xl), StatusLozenge md interactive, action row ("Add child", "Link", "Attach"),
          description (MarkdownEditor), children list, linked items, details fields (two-column grid of label in muted
          and value, 120px labels), activity Tabs, comment box sticky at the bottom
states    opening (slides in from the right, motion-base ease-out; reduced motion: fades in 1ms), loading (skeleton for
          title, fields and activity), loaded, not found ("This item does not exist or was moved"), no access
          ("You do not have access to this item on GitHub"), changed elsewhere (Banner at the top: "Updated by Ana a
          moment ago" with "Show changes"; unsaved edits are kept), transition error (Toast), resizing (drag the left
          edge between min and max, width saved per user)
tokens    bg canvas, left border line, shadow-panel, z-panel
a11y      a non-modal dialog (role=dialog, aria-labelledby the title, aria-modal="false"): the board behind stays usable;
          focus moves to the title on open and back to the card on close; Esc closes; the URL gains ?item=BA-142 so the
          browser back button closes it
used on   S05, S06, S07, S16, S17
```

### Full-page work item view (**added**, layout of S13 as a page)

```
size      content max 1200px, two columns: main 1fr (min 560px), details 360px on the right; below 1024px the
          details move above the activity in one column
states    same as SidePanel
a11y      <main> with the title as h1; same focus and live-update behaviour
used on   S13 (route /s/:key/item/:n)
```

### InlineEdit

```
variants  text (title), number (estimate), Markdown (description, via MarkdownEditor), select (status, priority,
          assignee, labels, sprint, version, components), date (due date)
states    view (looks like text; on hover a 1px line border and bg hover show it is editable, Lucide Pencil in muted),
          editing (input with line-strong border and focus ring; Save / Cancel IconButtons for multi-line types),
          saving (spinner, input read-only), error (danger border, message, the typed value is kept), read-only
          (no hover affordance)
tokens    hover, raised, line, line-strong, focus, danger
a11y      view mode is a button labelled "Edit title: Fix login redirect"; Enter or click enters edit mode and focuses
          the input; Enter saves (Cmd/Ctrl+Enter for multi-line), Esc cancels and returns focus to the button;
          saved and failed results are announced politely
used on   S13, S16, S06 (estimate)
```

### MarkdownEditor

```
variants  description (tall, starts at 160px), comment (starts at 80px, grows to 320px)
modes     write (textarea with a small toolbar: bold, italic, code, link, bulleted list, numbered list, checklist,
          mention; Lucide Bold, Italic, Code, Link, List, ListOrdered, ListChecks, AtSign), preview (rendered GitHub
          Flavored Markdown)
states    empty (placeholder "Add a description" / "Write a comment"), focused, mentions popup open (people from the
          repo's collaborators, Avatar + name + login), submitting, error (text kept), disabled for read-only users
          on description (comments still allowed)
tokens    raised, line-strong, focus, code-bg for code and inline code, link for links
a11y      toolbar is role=toolbar with arrow-key navigation; the mentions popup is a combobox listbox
          (aria-activedescendant); Cmd/Ctrl+Enter submits a comment; the write / preview switch is Tabs
used on   S12, S13
```

### Comment and ActivityItem (**added**)

```
variants  comment (Avatar lg, name, relative time with absolute time in a tooltip, Markdown body, Edit / Delete,
          reactions), history entry (one line: "Ana moved this from To do to In progress", muted, 13px)
states    default, editing, deleting (confirm), new live (live-flash), linked (target comment has a 2px accent
          left edge when opened from a link)
tokens    canvas, line separators, muted, live-flash
a11y      an <article> per comment with the author and time as its heading; times use <time datetime>
used on   S13
```

### ChildItemsList and LinkedItemRow (**added**)

```
variants  children (with progress bar "3 of 5 done"), links grouped by type ("blocks", "is blocked by", "duplicates",
          "relates to")
row       32px: WorkTypeIcon, key, title, StatusLozenge sm, Avatar sm, remove IconButton on hover
states    empty (just the "Add" button), loading, at the GitHub cap (100 children, 50 links: "Add" disabled with
          a tooltip "GitHub allows up to 100 child items"), error
a11y      lists with an h3 heading; remove buttons are labelled "Remove link to BA-12"
used on   S13, S15
```

---

## Forms and pickers

### TextInput and Textarea (**added**)

```
sizes     sm 28px, md 32px (default), lg 40px
states    default (bg raised, 1px line-strong border), hover (border fg),
          focus-visible (2px focus ring, border accent), disabled, read-only (bg surface, no border change), error,
          with leading icon, with clear button
tokens    raised, line-strong, focus, danger, muted placeholder
a11y      always a visible <label> (or aria-label in toolbars); help text and errors via aria-describedby
used on   all forms
```

### Select / Dropdown (and Combobox)

```
variants  single, multi (chips inside the trigger), searchable (combobox), user picker (Avatar + name + login,
          "Assign to me" pinned at the top), label picker (LabelChip options; "Create label: name" as the last
          option when the text matches nothing), repo picker (owner filter + search, S03/S04), sprint picker,
          version picker
sizes     trigger sm/md/lg; popover min-width = trigger, max-height 320px
states    closed, open, highlighted option (bg hover), selected option (Lucide Check, text fg), loading (spinner row
          "Loading people"), empty ("No matches"), error ("Could not load. Try again"), disabled, creating (spinner on
          the create option)
tokens    raised, line-strong, hover, selected, shadow-overlay, radius sm trigger / md popover, z-dropdown
a11y      Bits UI Select or Combobox: role=combobox with aria-expanded, listbox options, typeahead, Home/End,
          Enter selects, Esc closes; multi-select announces "Label bug added"
used on   everywhere (S03, S04, S09, S10, S11, S12, S13, S16, S17, S19, S21, S22, S23)
```

### Checkbox, Radio, Switch (**added**)

```
sizes     16px box, 20px hit area padding to 24px; Switch 32 by 18px
states    unchecked (1px line-strong border, bg raised), checked (bg accent, Lucide Check in on-accent),
          indeterminate (bg accent, dash), hover, focus-visible, disabled, error
tokens    accent, on-accent, line-strong, raised, focus
a11y      Bits UI Checkbox, RadioGroup, Switch; labels are clickable; Switch is role=switch with aria-checked
used on   S06, S11 (destination radio), S16, S17, S19, S25
```

### DatePicker

```
variants  single date, range (sprint start and end)
sizes     input md; calendar popover 288px
states    closed, open, today (1px accent ring), selected (bg accent, text on-accent), in range (bg selected),
          disabled dates (text-disabled), invalid typed date (error text "Use a date like 2026-12-23"), end before
          start (error "End date must be after the start date")
tokens    raised, accent, on-accent, selected, shadow-overlay
a11y      Bits UI DatePicker: typed entry with segments, the calendar is a grid with arrow keys, PageUp/PageDown
          for months; the format follows the browser locale
used on   S10, S13, S20, FilterMenu (due date custom range)
```

### QueryInput (with autocomplete)

```
variants  search (S17, single line that grows to 4 lines), custom filter editor (S09)
sizes     md 32px min height; font mono text-sm
syntax    fields, operators, functions and values from architecture.md "Query language"; tokens tinted with roles
          (fields fg/600, operators link, strings success-text, functions accent-text, errors danger-text with a
          wavy underline); colour is a hint, never required to understand the query
autocomplete
          a listbox under the caret: fields at the start of a clause, operators after a field, values after an
          operator (people, statuses with lozenges, labels with chips, sprints, versions), keywords after a value
          (AND, OR, ORDER BY); each suggestion shows its kind in muted on the right
states    empty (placeholder "type = bug AND status != Done"), typing, suggestions open, loading values,
          valid (Lucide CircleCheck in success), invalid (Lucide CircleAlert in danger-text plus the message under the
          input, for example "Unknown field 'stauts'. Did you mean status?"), too complex for basic mode (info note
          "This query uses OR, so it opens in query mode"), running (search button loading)
tokens    raised, line-strong, focus, danger, success-text, link, accent-text, code-bg for suggestion kind pills
a11y      role=combobox, aria-autocomplete="list", aria-activedescendant on the listbox; Tab or Enter accepts a
          suggestion, Esc closes the list (a second Esc clears focus), Cmd/Ctrl+Enter runs the query; validation
          messages are in a polite live region; suggestions are announced with their kind ("status, field")
used on   S17, S09
```

---

## Overlays and feedback

### Modal / Dialog

```
variants  small 400px (confirm), medium 560px (start sprint, link), large 800px (create item full form, bulk edit),
          full-screen sheet below 640px
states    opening (fade + 4px rise, motion-base; reduced motion: fade only), open, submitting (primary button
          loading, fields read-only), error (Banner at the top of the body, fields keep their values), partial
          failure (S11, S19: a results list with retry), closing with unsaved changes (confirm "Discard changes?")
tokens    bg raised, shadow-overlay, radius lg, overlay backdrop (bg-overlay), header 56px with text-md title,
          footer 64px with buttons right-aligned (primary last), z-overlay for the backdrop and z-modal for the dialog
a11y      Bits UI Dialog: role=dialog (alertdialog for destructive confirms), aria-modal, focus trapped, first field
          focused on open (the cancel button for destructive confirms), Esc closes unless submitting, focus returns
          to the trigger
used on   S04, S10, S11, S12, S14, S15, S19, S08 (add status), S20 (release), S21 (delete)
```

Destructive confirm example (our wording): title "Delete status In review?", body "3 items use this status. Choose where they go before it is deleted.", buttons "Cancel" and "Move items and delete".

### Popover (**added**)

```
use       non-menu floating content: FilterMenu, user cards on avatar hover, sprint goal, card colour legend
tokens    raised, shadow-overlay, radius md, z-dropdown
a11y      Bits UI Popover: focus moves inside when opened by keyboard, Esc closes
```

### Toast

```
variants  success (Lucide CircleCheck), error (Lucide CircleAlert), info (Lucide Info), with action (undo / view)
size      360px wide, bottom-left on desktop (clear of the side panel), bottom full width minus 16px on phone; stack
          up to 3, newest at the bottom
states    entering (slide up 8px + fade, motion-base; reduced motion: fade), shown, auto-dismiss (5s info and success,
          8s with an action), sticky (errors stay until closed), paused while hovered or focused, dismissing
tokens    bg inverse-bg, text inverse-text, secondary text inverse-muted, action inverse-link, radius md, shadow-overlay,
          z-toast; the status icon is drawn in inverse-text (the icon shape, not its colour, tells success, error
          and info apart), so no extra colour pairs are needed on the inverse surface
a11y      success and info in a polite live region (role=status), errors in an assertive one (role=alert); the
          action is a real button reachable with F8 ("jump to notifications") and Tab; auto-dismiss never removes a
          toast that has focus
used on   all screens
```

Examples: "BA-150 created" with "View"; "Moved 4 items to Sprint 12" with "Undo"; "Could not move BA-142. GitHub says the item changed. Reloaded the latest version."

### Banner (**added**)

```
variants  info (info-subtle / info-text), warning (warning-subtle / warning-text), error (danger-subtle / danger-text),
          offline ("You are offline. Changes will be sent when you reconnect."), read-only ("You can view and comment.
          Editing needs write access on GitHub."), live change in an open item
size      full width of its region, 40px min, text-sm, Lucide icon 16px, optional action link and close button
a11y      role=status (role=alert for errors); not dismissible when it explains a blocked action
used on   S05, S06, S13, S01 (OAuth errors), S03 (org approval needed), S25 (push unsupported)
```

### Tooltip

```
size      max-width 280px, text-xs, px 8px py 4px
states    hidden, shown after 500ms hover or immediately on focus, hides on Esc
tokens    bg inverse-bg, text inverse-text, radius sm, z-tooltip, Kbd hints in inverse-muted
a11y      Bits UI Tooltip: aria-describedby on the trigger; never the only place important information lives
          (truncated titles also get the full text in the accessible name)
used on   all screens
```

### EmptyState

```
variants  per screen, with action; small (inside a column, panel or menu) or large (whole page)
layout    large: a 48px Lucide icon in muted inside a 96px circle of surface, title text-md, one or two lines in
          muted (max 420px), primary action, optional secondary link; small: icon 20px and one line
tokens    surface, muted, fg
a11y      the title is a heading at the right level for its region
used on   all screens
```

Our wording, per screen:

| screen | title | body | action |
| --- | --- | --- | --- |
| S02 spaces | "No spaces yet" | "A space groups the work from one or more GitHub repositories." | "Create a space" |
| S02 no write access | "No repositories you can write to" | "Ask a repository owner for write access, or create a repository on GitHub first." | "Open GitHub" |
| S05 board | "This board is empty" | "Create an item, or pull work in from the backlog." | "Create item" |
| S05 no active sprint | "No sprint is running" | "Start a sprint from the backlog to see its work here." | "Go to backlog" |
| S05 filtered to nothing | "Nothing matches these filters" | "Try removing a filter." | "Clear filters" |
| S06 backlog | "Your backlog is clear" | "New items land here until you plan them into a sprint." | "Create item" |
| S16 list | "No items to list" | "Items from this space's repositories show up here." | "Create item" |
| S17 search | "No results" | "Check the spelling, or widen the query." | "Clear query" |
| S18 filters | "No saved filters" | "Save a search to come back to it in one click." | "Go to search" |
| S20 releases | "No versions" | "Versions track what ships together. They are GitHub milestones." | "Create version" |
| S21 components | "No components" | "Components split a space into areas, like API or Web." | "Create component" |
| S24 inbox | "You are all caught up" | "Changes to items you watch will show here." | none |
| error (any) | "Something went wrong" | "We could not load this. It may be GitHub or your connection." | "Try again" |
| no permission | "You do not have access" | "This lives in a repository you cannot open on GitHub." | "Back to spaces" |

### Skeleton / Spinner

```
variants  skeleton card (64px block with two text bars), skeleton row (40px), skeleton panel (title bar, 6 field rows,
          3 comment blocks), spinner 12 / 16 / 24px
states    shimmer (a soft left-to-right highlight, 1.4s loop; reduced motion: static blocks), shown after 200ms only
          (no flash for fast loads), at most 10 skeleton rows
tokens    blocks btn-secondary, shimmer highlight hover; spinner stroke accent on a line track
a11y      the loading region has aria-busy="true" and a visually hidden "Loading board"; spinners are aria-hidden
          when the control already says it is busy
used on   all screens
```

### ProgressBar

```
variants  sprint (three segments by status category), version (done vs remaining), bulk job (determinate with
          "34 of 120" text), indeterminate (unknown total)
size      6px tall (inline), 8px (dialogs); radius pill
states    in progress, complete (success), failed part (danger segment with a "12 failed" link), throttled (info text
          "Waiting for GitHub's rate limit, about 40s")
tokens    track btn-secondary; segments status-todo-text, status-progress-text, status-done-text (solid fills of the
          lozenge text colours so they pass 3:1), success, danger
a11y      role=progressbar with aria-valuenow / aria-valuemax and a text label; segmented bars also print the numbers
used on   S06, S11, S19, S20, S13 (children)
```

### KeyboardShortcuts

```
variants  help dialog (opened with "?"), hints in tooltips and menus
layout    medium Dialog, three columns of groups (Global, Board, Work item), each row "action" + Kbd keys
keys      / search, c create, g then b board, g then l backlog, j / k next and previous, x select, Enter open,
          e edit title, a assign to me, i assign, w watch, . item menu, [ collapse sidebar, ? this dialog, Esc close
states    open; shortcuts can be turned off in S25 (for screen-reader users whose readers use single keys)
a11y      single-key shortcuts only fire when focus is not in a text field and can be disabled (WCAG 2.1.4)
used on   all screens
```

### NotificationItem

```
variants  unread (6px accent dot, title fg/600), read (title fg/400), grouped (several changes to one item: "Ana and
          2 others changed BA-142")
size      64px min; Avatar md, text-sm summary, relative time muted, item key mono
states    default, hover (bg hover), focus-visible (inset), marking read
tokens    canvas, hover, accent dot, muted
a11y      a list of links; unread state is in the accessible name ("Unread: Ana moved BA-142 to Done"); "Mark all as
          read" button at the top; the bell badge says "4 unread notifications"
used on   S24, TopNav bell popover
```

### Table

```
variants  sortable, selectable (checkbox column), inline edit (cells use InlineEdit), dense (32px rows) and default (40px)
size      header 36px sticky, text-xs/600 muted; cells text-sm; first column (key) sticky on horizontal scroll
states    default, row hover (bg hover), row selected (bg selected), sorted column (Lucide ArrowUp / ArrowDown),
          focus-visible on a cell (inset ring), editing cell, empty (EmptyState small in the body), loading (skeleton
          rows), paging ("Load 50 more" button and "Showing 50 of 312"), error row
tokens    canvas, surface header, line, hover, selected
a11y      a real <table> (role=grid only for S16 inline editing, with arrow-key cell navigation and Enter to edit);
          sort buttons in headers with aria-sort; the column chooser is a menu of checkboxes
used on   S16, S17, S18, S20, S21, S22, S23
```

### StatusChip for board settings (**added**)

```
use       a draggable status inside column lanes and the unmapped panel in S08
size      32px, full lane width, StatusLozenge sm + item count in muted + drag handle
states    default, dragging (shadow-drag), drop preview, unmapped (dashed border, warning text "Hidden from the board")
a11y      keyboard drag as Card, announcing "Ready for testing, in column Review"
used on   S08
```

### TemplateCard (**added**)

```
use       choosing Scrum or Kanban in S04
size      280 by 160px; title text-md, two lines muted, a simple illustration from our own set (replica-brand)
states    default (border line), hover (border line-strong), selected (2px accent border, bg selected, Lucide CircleCheck),
          focus-visible
a11y      radio group: each card is a radio with its title as label and the description as aria-describedby
used on   S04
```
