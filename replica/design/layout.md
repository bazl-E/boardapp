# Layout

Dimensions, breakpoints, scrolling, layering and motion for the app shell and its main views. Values are tokens (`size`, `z`, `motion` in `tokens.json`); classes are in `tailwind.md`.

## App shell

```
+----------------------------------------------------------------------+
| TopNav 56px (sticky, z-topbar)                                       |
+-----------+----------------------------------------------+-----------+
| Space     | Page header (breadcrumb, title, actions) 56px |           |
| sidebar   +----------------------------------------------+ Side      |
| 240px     | Filter bar 48px                              | panel     |
| (56px     +----------------------------------------------+ 40%       |
| collapsed)| Content: board / backlog / list              | min 480   |
|           | (scrolls; board scrolls horizontally)        | max 960   |
+-----------+----------------------------------------------+-----------+
```

| part | size | notes |
| --- | --- | --- |
| TopNav | 56px tall | full width, sticky; bottom border `line` |
| SpaceSidebar | 240px expanded, 56px collapsed | right border `line`; bg `surface`; scrolls on its own |
| Page header | 56px | breadcrumb `text-sm` above the title `text-lg`; actions right |
| Filter bar | 48px | wraps on tablet, collapses on phone (see below) |
| Content gutter | 24px left and right (desktop), 16px (tablet and phone) | 4px base: every gap is a multiple of 4 |
| Board column | 272px wide, 8px gap, 8px inner padding | bg `sunken`; cards 256px wide |
| Card | min 64px tall, 8px padding, 6px internal gap, 4px between cards | |
| Backlog row | 40px | sprint header 48px, gap between sprint containers 16px |
| List table row | 40px default, 32px dense | header 36px |
| Side panel | 40% of the viewport, min 480px, max 960px | user can drag the left edge; width remembered per user |
| Full-page item | content max 1200px, main column min 560px, details column 360px | centred in the content area |
| Dialogs | 400 / 560 / 800px | full-screen sheet below 640px |
| Popovers and menus | menus 200 to 320px; filter menu 520px | 4px from the trigger |
| Toasts | 360px | bottom-left, 16px from the edges (clear of the side panel on the right) |

Text is 14px base (`text-base`) with 20px lines; dense UI (cards, tables) uses 13px. Numbers that line up use `tabular-nums`.

## Breakpoints

Desktop first, because boards are desk work, but every screen works on a phone (features.csv: mobile-friendly layout, should).

| name | min width | Tailwind | shell |
| --- | --- | --- | --- |
| phone | 0 | (base) | no sidebar (opens as an overlay drawer from a TopNav button); TopNav shows the mark, search icon, Create icon and avatar; filter bar becomes one "Filters (n)" button opening a sheet; side panel becomes a full-screen sheet; dialogs are full-screen sheets; touch targets 40px |
| tablet | 768px | `md:` | sidebar collapsed to 56px by default, expands as an overlay (does not push content); filter bar wraps to two rows; side panel at min 480px or full width if the content would drop below 320px |
| desktop | 1024px | `lg:` | sidebar expanded 240px by default (pushes content); side panel docked |
| wide | 1440px | `xl:` | same as desktop; the full-page item view gets its max width 1200px with extra margin |

Custom values in `@theme`: Tailwind's default `md` (48rem = 768px), `lg` (64rem = 1024px) and `xl` (80rem = 1280px) are close; we override `--breakpoint-xl: 90rem` (1440px) and leave the others.

## Sidebar collapse

- Toggle: the collapse button at the bottom of the sidebar, the `[` key, or the TopNav menu button (tablet and phone).
- Desktop: expanded (240px) and collapsed (56px) both push the content; the choice is remembered per user (localStorage, with a safe default when storage is blocked).
- Collapsed: icons only, each with a tooltip on hover and focus, the space switcher shows only the space avatar.
- Hover peek: on desktop, hovering the collapsed rail for 300ms opens it as an overlay (z-sidebar, `shadow-overlay`) without moving the content; leaving closes it. Keyboard focus inside also keeps it open.
- Tablet and phone: an overlay drawer 280px wide (phone: up to 85% of the width) with the `overlay` backdrop; Esc, a backdrop tap or choosing an item closes it; focus is trapped while open.
- Motion: width or slide `motion-base` with `ease-out` opening and `ease-in` closing; reduced motion: no animation.

## Board scrolling

- The board area scrolls in both directions: horizontally across columns, vertically inside each column (headers stay sticky at the top of each column, z-column-header).
- Swimlanes: the whole board scrolls vertically and lanes stack; each lane header sticks to the left edge (`position: sticky; left: 0`) so its name stays visible while scrolling horizontally.
- Horizontal scroll by trackpad, Shift + wheel, a visible scrollbar at the bottom of the board, and drag auto-scroll: while dragging a card within 48px of the board's left or right edge, the board scrolls at up to 16px per frame, faster closer to the edge (the same at the top and bottom of a column).
- Keyboard: moving focus to a card in an off-screen column scrolls it into view (`scrollIntoView({ block: 'nearest', inline: 'nearest' })`).
- With the side panel open, the board keeps scrolling behind it; the card that opened the panel scrolls into view if the panel would cover it.
- Phone: columns stay 272px, the board snaps per column (`scroll-snap-type: x mandatory`), and a column tab strip above the board ("To do 4, In progress 2, Done 7") jumps between columns.
- Virtualisation: columns with more than 100 cards and backlogs with more than 200 rows use `@tanstack/svelte-virtual`.

## Side panel versus full page

| | side panel | full page |
| --- | --- | --- |
| opened by | click on a card, row or key; Enter on a focused card or row | "Open as page" in the panel, Cmd/Ctrl+click, middle click, a shared link, a notification |
| URL | current page plus `?item=BA-142` | `/s/:key/item/:n` |
| behind it | the board or backlog stays live and usable (non-modal) | nothing; it is the page |
| back button | closes the panel | goes to the previous page |
| width | 40%, min 480px, max 960px, resizable | content max 1200px |
| below 768px | full-screen sheet with a back arrow | the same page in one column |
| layout | one column: title, status, description, children, links, details as a two-column grid, activity | two columns: main (title, description, children, links, activity) and details (360px) |

Opening another card while the panel is open swaps the content in place (no close and reopen animation). J/K in the panel moves to the next or previous item of the list it came from.

## Z-index scale

| layer | value | what |
| --- | --- | --- |
| base | 0 | page content |
| sticky | 10 | sticky table headers, sticky swimlane names, sticky comment box |
| column-header | 20 | board column headers over scrolling cards |
| sidebar | 30 | the sidebar, also when peeking as an overlay |
| topbar | 40 | TopNav |
| panel | 50 | work item side panel |
| dropdown | 60 | menus, selects, popovers, the filter menu, autocomplete |
| drag | 70 | the card or row being dragged (above menus and the panel) |
| overlay | 80 | dialog backdrop, drawer backdrop |
| modal | 90 | dialogs, drawers, sheets |
| toast | 100 | toasts (stay visible above dialogs) |
| tooltip | 110 | tooltips (always on top) |

Popovers opened from inside a dialog are portalled and use `modal + 5` so they sit above it; Bits UI portals handle this when the dialog's content is the portal target.

## Motion

Calm and quick: motion explains where something went, it never decorates.

| token | value | use |
| --- | --- | --- |
| `duration-instant` | 80ms | hover colour changes, pressed states |
| `duration-fast` | 120ms | menus and tooltips appearing, focus rings, chevrons turning |
| `duration-base` | 180ms | dialogs, side panel, sidebar width, toasts, card settling after a drop |
| `duration-slow` | 260ms | full-board reflow after a filter change, sheets on phone |
| `ease` (standard) | cubic-bezier(.2,.8,.2,1) | most movement |
| `ease-out` | cubic-bezier(0,0,.2,1) | things entering (panel, dialog, toast) |
| `ease-in` | cubic-bezier(.4,0,1,1) | things leaving (closing is 20% faster than opening) |

Specific motions:

- Card drag: lifts with `shadow-drag` and a 1.5 degree tilt in 80ms; other cards make room over 180ms; on drop the card settles into place over 180ms.
- Live update: a card moved by someone else animates to its new column over 260ms (FLIP), then flashes `live-flash` fading out over 1200ms.
- Side panel: slides in 24px plus fade over 180ms.
- Dialog: fades in with a 4px rise over 180ms; the backdrop fades over 120ms.
- Toast: slides up 8px plus fade over 180ms.
- Skeleton shimmer: 1.4s loop.

Reduced motion (`prefers-reduced-motion: reduce`): `tokens.css` sets every duration to 1ms, and components additionally:

- replace slides, rises, tilts and FLIP moves with an instant change (a fade at most);
- stop the skeleton shimmer (static blocks);
- replace the live-update flash with a small `info-text` dot on the card for 5 seconds;
- keep drag and drop working, with no tilt and no settle animation;
- turn off smooth scrolling (`scroll-behavior: auto`) and drag auto-scroll acceleration (constant speed).
