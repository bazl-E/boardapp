# Tailwind CSS v4 mapping

Generated from `tokens.json` together with `tokens.css`. Components use the classes below and never raw hex, never Tailwind's built-in palette (`bg-blue-500`, `text-gray-600`), and never arbitrary colour values (`bg-[#fff]`).

## How it fits together

1. `tokens.css` holds the raw values as `--ba-*` custom properties, with the light theme on `:root` and the dark theme on `[data-theme="dark"]` and under `prefers-color-scheme: dark` (guarded by `:root:not([data-theme="light"])`).
2. `app.css` imports Tailwind, then `tokens.css`, then declares the block below with `@theme inline`. `inline` makes every utility point straight at the `--ba-*` variable (`bg-surface` becomes `background-color: var(--ba-surface)`), so switching `data-theme` re-colours everything with no rebuild and no `dark:` variants.
3. `--color-*: initial` removes Tailwind's default palette, so a stray `bg-blue-500` produces no CSS and shows up in review.

The prefix is `--ba-` (boardapp) so the raw values never share a name with Tailwind's `--color-*` theme keys; a mapping like `--color-surface: var(--color-surface)` would be circular.

## app.css

```css
@import "tailwindcss";
@import "./tokens.css";

@theme inline {
  --color-*: initial;
  --color-transparent: transparent;
  --color-current: currentColor;

  --color-canvas: var(--ba-bg);
  --color-surface: var(--ba-surface);
  --color-sunken: var(--ba-surface-sunken);
  --color-raised: var(--ba-surface-raised);
  --color-hover: var(--ba-surface-hover);
  --color-selected: var(--ba-surface-selected);
  --color-line: var(--ba-border);
  --color-line-strong: var(--ba-border-input);
  --color-fg: var(--ba-text);
  --color-muted: var(--ba-text-muted);
  --color-disabled: var(--ba-text-disabled);
  --color-accent: var(--ba-accent);
  --color-accent-hover: var(--ba-accent-hover);
  --color-accent-pressed: var(--ba-accent-pressed);
  --color-accent-subtle: var(--ba-accent-subtle);
  --color-link: var(--ba-accent-text);
  --color-on-accent: var(--ba-on-accent);
  --color-focus: var(--ba-focus);
  --color-danger: var(--ba-danger);
  --color-danger-hover: var(--ba-danger-hover);
  --color-danger-subtle: var(--ba-danger-subtle);
  --color-danger-text: var(--ba-danger-text);
  --color-on-danger: var(--ba-on-danger);
  --color-success: var(--ba-success);
  --color-success-subtle: var(--ba-success-subtle);
  --color-success-text: var(--ba-success-text);
  --color-warning: var(--ba-warning);
  --color-warning-subtle: var(--ba-warning-subtle);
  --color-warning-text: var(--ba-warning-text);
  --color-on-warning: var(--ba-on-warning);
  --color-info-subtle: var(--ba-info-subtle);
  --color-info-text: var(--ba-info-text);
  --color-btn-secondary: var(--ba-btn-secondary);
  --color-btn-secondary-hover: var(--ba-btn-secondary-hover);
  --color-status-todo-bg: var(--ba-status-todo-bg);
  --color-status-todo-text: var(--ba-status-todo-text);
  --color-status-progress-bg: var(--ba-status-progress-bg);
  --color-status-progress-text: var(--ba-status-progress-text);
  --color-status-done-bg: var(--ba-status-done-bg);
  --color-status-done-text: var(--ba-status-done-text);
  --color-priority-highest: var(--ba-priority-highest);
  --color-priority-high: var(--ba-priority-high);
  --color-priority-medium: var(--ba-priority-medium);
  --color-priority-low: var(--ba-priority-low);
  --color-priority-lowest: var(--ba-priority-lowest);
  --color-priority-track: var(--ba-priority-track);
  --color-type-epic: var(--ba-type-epic);
  --color-type-story: var(--ba-type-story);
  --color-type-task: var(--ba-type-task);
  --color-type-bug: var(--ba-type-bug);
  --color-type-subtask: var(--ba-type-subtask);
  --color-on-type: var(--ba-on-type);
  --color-label-bg: var(--ba-label-bg);
  --color-label-text: var(--ba-label-text);
  --color-wip-over-bg: var(--ba-wip-over-bg);
  --color-wip-over-text: var(--ba-wip-over-text);
  --color-wip-under-bg: var(--ba-wip-under-bg);
  --color-wip-under-text: var(--ba-wip-under-text);
  --color-flagged-bg: var(--ba-flagged-bg);
  --color-flagged-edge: var(--ba-flagged-edge);
  --color-flagged-icon: var(--ba-flagged-icon);
  --color-inverse-bg: var(--ba-inverse-bg);
  --color-inverse-text: var(--ba-inverse-text);
  --color-inverse-muted: var(--ba-inverse-muted);
  --color-inverse-link: var(--ba-inverse-link);
  --color-avatar-bg: var(--ba-avatar-bg);
  --color-avatar-text: var(--ba-avatar-text);
  --color-code-bg: var(--ba-code-bg);
  --color-drop-bg: var(--ba-drop-bg);
  --color-drop-border: var(--ba-drop-border);
  --color-live-flash: var(--ba-live-flash);

  --font-*: initial;
  --font-sans: var(--ba-font-sans);
  --font-mono: var(--ba-font-mono);
  --text-xs: var(--ba-text-xs);
  --text-xs--line-height: var(--ba-text-xs-line);
  --text-xs--font-weight: var(--ba-text-xs-weight);
  --text-sm: var(--ba-text-sm);
  --text-sm--line-height: var(--ba-text-sm-line);
  --text-sm--font-weight: var(--ba-text-sm-weight);
  --text-base: var(--ba-text-base);
  --text-base--line-height: var(--ba-text-base-line);
  --text-base--font-weight: var(--ba-text-base-weight);
  --text-md: var(--ba-text-md);
  --text-md--line-height: var(--ba-text-md-line);
  --text-md--font-weight: var(--ba-text-md-weight);
  --text-lg: var(--ba-text-lg);
  --text-lg--line-height: var(--ba-text-lg-line);
  --text-lg--font-weight: var(--ba-text-lg-weight);
  --text-xl: var(--ba-text-xl);
  --text-xl--line-height: var(--ba-text-xl-line);
  --text-xl--font-weight: var(--ba-text-xl-weight);
  --radius-xs: var(--ba-radius-xs);
  --radius-sm: var(--ba-radius-sm);
  --radius-md: var(--ba-radius-md);
  --radius-lg: var(--ba-radius-lg);
  --radius-pill: var(--ba-radius-pill);
  --breakpoint-xl: 90rem; /* 1440px wide layout; md 768px and lg 1024px stay default */
  --ease-standard: var(--ba-ease);
  --ease-in: var(--ba-ease-in);
  --ease-out: var(--ba-ease-out);
}

/* non-colour tokens that need dark-mode or reduced-motion overrides, as utilities */
@utility shadow-raised { box-shadow: var(--ba-shadow-raised); }
@utility shadow-drag { box-shadow: var(--ba-shadow-drag); }
@utility shadow-overlay { box-shadow: var(--ba-shadow-overlay); }
@utility shadow-panel { box-shadow: var(--ba-shadow-panel); }
@utility z-base { z-index: var(--ba-z-base); }
@utility z-sticky { z-index: var(--ba-z-sticky); }
@utility z-column-header { z-index: var(--ba-z-column-header); }
@utility z-sidebar { z-index: var(--ba-z-sidebar); }
@utility z-topbar { z-index: var(--ba-z-topbar); }
@utility z-panel { z-index: var(--ba-z-panel); }
@utility z-dropdown { z-index: var(--ba-z-dropdown); }
@utility z-drag { z-index: var(--ba-z-drag); }
@utility z-overlay { z-index: var(--ba-z-overlay); }
@utility z-modal { z-index: var(--ba-z-modal); }
@utility z-toast { z-index: var(--ba-z-toast); }
@utility z-tooltip { z-index: var(--ba-z-tooltip); }
@utility motion-instant { transition-duration: var(--ba-duration-instant); transition-timing-function: var(--ba-ease); }
@utility motion-fast { transition-duration: var(--ba-duration-fast); transition-timing-function: var(--ba-ease); }
@utility motion-base { transition-duration: var(--ba-duration-base); transition-timing-function: var(--ba-ease); }
@utility motion-slow { transition-duration: var(--ba-duration-slow); transition-timing-function: var(--ba-ease); }
@utility bg-overlay { background-color: var(--ba-overlay); }
@utility focus-ring { outline: 2px solid var(--ba-focus); outline-offset: 2px; }
@utility focus-ring-inset { outline: 2px solid var(--ba-focus); outline-offset: -2px; }
@utility w-column { width: var(--ba-size-column); flex: none; }
@utility w-sidebar { width: var(--ba-size-sidebar); }
@utility w-sidebar-collapsed { width: var(--ba-size-sidebar-collapsed); }
@utility h-topbar { height: var(--ba-size-topbar); }
@utility h-row { height: var(--ba-size-backlog-row); }
@utility w-panel { width: clamp(var(--ba-size-panel-min), 40vw, var(--ba-size-panel-max)); }

/* one focus style for the whole app */
@layer base {
  :focus-visible { outline: 2px solid var(--ba-focus); outline-offset: 2px; }
  ::selection { background: var(--ba-accent-subtle); color: var(--ba-text); }
}
```

Spacing keeps Tailwind's default `--spacing: 0.25rem` (4px), which is our base: `p-1` 4px, `gap-2` 8px, `px-3` 12px, `p-0.5` 2px, `gap-1.5` 6px.

## Colour classes

The role name in `tokens.json` is on the left; the Tailwind name is shorter where the role name would read badly as a class (`bg-bg`, `text-text`, `border-border`).

| token role | Tailwind name | example classes | light | dark |
| --- | --- | --- | --- | --- |
| `bg` | `canvas` | `bg-canvas` / `text-canvas` / `border-canvas` | `#ffffff` | `#16181d` |
| `surface` | `surface` | `bg-surface` / `text-surface` / `border-surface` | `#f5f6f8` | `#1c1f25` |
| `surface-sunken` | `sunken` | `bg-sunken` / `text-sunken` / `border-sunken` | `#eceef2` | `#111317` |
| `surface-raised` | `raised` | `bg-raised` / `text-raised` / `border-raised` | `#ffffff` | `#23262e` |
| `surface-hover` | `hover` | `bg-hover` / `text-hover` / `border-hover` | `#e6e9ee` | `#2b2f38` |
| `surface-selected` | `selected` | `bg-selected` / `text-selected` / `border-selected` | `#ecebfc` | `#2c2954` |
| `border` | `line` | `bg-line` / `text-line` / `border-line` | `#dcdfe5` | `#323741` |
| `border-input` | `line-strong` | `bg-line-strong` / `text-line-strong` / `border-line-strong` | `#7a828e` | `#7a8290` |
| `text` | `fg` | `bg-fg` / `text-fg` / `border-fg` | `#161a21` | `#e7e9ed` |
| `text-muted` | `muted` | `bg-muted` / `text-muted` / `border-muted` | `#555d69` | `#a3aab5` |
| `text-disabled` | `disabled` | `bg-disabled` / `text-disabled` / `border-disabled` | `#9aa1ab` | `#646b76` |
| `accent` | `accent` | `bg-accent` / `text-accent` / `border-accent` | `#4c3fd3` | `#a097ff` |
| `accent-hover` | `accent-hover` | `bg-accent-hover` / `text-accent-hover` / `border-accent-hover` | `#3f33b8` | `#b3abff` |
| `accent-pressed` | `accent-pressed` | `bg-accent-pressed` / `text-accent-pressed` / `border-accent-pressed` | `#34299c` | `#c4beff` |
| `accent-subtle` | `accent-subtle` | `bg-accent-subtle` / `text-accent-subtle` / `border-accent-subtle` | `#ecebfc` | `#2c2954` |
| `accent-text` | `link` | `bg-link` / `text-link` / `border-link` | `#4337c4` | `#aca4ff` |
| `on-accent` | `on-accent` | `bg-on-accent` / `text-on-accent` / `border-on-accent` | `#ffffff` | `#15123a` |
| `focus` | `focus` | `bg-focus` / `text-focus` / `border-focus` | `#4c3fd3` | `#a097ff` |
| `danger` | `danger` | `bg-danger` / `text-danger` / `border-danger` | `#c22a2a` | `#f0726a` |
| `danger-hover` | `danger-hover` | `bg-danger-hover` / `text-danger-hover` / `border-danger-hover` | `#a52121` | `#f48b84` |
| `danger-subtle` | `danger-subtle` | `bg-danger-subtle` / `text-danger-subtle` / `border-danger-subtle` | `#fdeceb` | `#3d1f1f` |
| `danger-text` | `danger-text` | `bg-danger-text` / `text-danger-text` / `border-danger-text` | `#b02424` | `#ff8f87` |
| `on-danger` | `on-danger` | `bg-on-danger` / `text-on-danger` / `border-on-danger` | `#ffffff` | `#2a0c0b` |
| `success` | `success` | `bg-success` / `text-success` / `border-success` | `#1d7448` | `#4fc386` |
| `success-subtle` | `success-subtle` | `bg-success-subtle` / `text-success-subtle` / `border-success-subtle` | `#e2f4e9` | `#183424` |
| `success-text` | `success-text` | `bg-success-text` / `text-success-text` / `border-success-text` | `#18653e` | `#6fd39d` |
| `warning` | `warning` | `bg-warning` / `text-warning` / `border-warning` | `#e8a600` | `#f0b72f` |
| `warning-subtle` | `warning-subtle` | `bg-warning-subtle` / `text-warning-subtle` / `border-warning-subtle` | `#fff3d4` | `#3a2e10` |
| `warning-text` | `warning-text` | `bg-warning-text` / `text-warning-text` / `border-warning-text` | `#7d4c00` | `#f3c45a` |
| `on-warning` | `on-warning` | `bg-on-warning` / `text-on-warning` / `border-on-warning` | `#1f1600` | `#1f1600` |
| `info-subtle` | `info-subtle` | `bg-info-subtle` / `text-info-subtle` / `border-info-subtle` | `#e3edfd` | `#1a2a45` |
| `info-text` | `info-text` | `bg-info-text` / `text-info-text` / `border-info-text` | `#1c4f9e` | `#8fb7ff` |
| `btn-secondary` | `btn-secondary` | `bg-btn-secondary` / `text-btn-secondary` / `border-btn-secondary` | `#e9ebef` | `#2b2f38` |
| `btn-secondary-hover` | `btn-secondary-hover` | `bg-btn-secondary-hover` / `text-btn-secondary-hover` / `border-btn-secondary-hover` | `#dde0e6` | `#353a45` |
| `status-todo-bg` | `status-todo-bg` | `bg-status-todo-bg` / `text-status-todo-bg` / `border-status-todo-bg` | `#e6e8ec` | `#343944` |
| `status-todo-text` | `status-todo-text` | `bg-status-todo-text` / `text-status-todo-text` / `border-status-todo-text` | `#3b424d` | `#d3d7de` |
| `status-progress-bg` | `status-progress-bg` | `bg-status-progress-bg` / `text-status-progress-bg` / `border-status-progress-bg` | `#dbe7fd` | `#1d3561` |
| `status-progress-text` | `status-progress-text` | `bg-status-progress-text` / `text-status-progress-text` / `border-status-progress-text` | `#1a4c9c` | `#a8c7ff` |
| `status-done-bg` | `status-done-bg` | `bg-status-done-bg` / `text-status-done-bg` / `border-status-done-bg` | `#d9f1e2` | `#173a27` |
| `status-done-text` | `status-done-text` | `bg-status-done-text` / `text-status-done-text` / `border-status-done-text` | `#155f39` | `#8fe0b2` |
| `priority-highest` | `priority-highest` | `bg-priority-highest` / `text-priority-highest` / `border-priority-highest` | `#c22a2a` | `#f0726a` |
| `priority-high` | `priority-high` | `bg-priority-high` / `text-priority-high` / `border-priority-high` | `#cc5214` | `#f39550` |
| `priority-medium` | `priority-medium` | `bg-priority-medium` / `text-priority-medium` / `border-priority-medium` | `#a36600` | `#e3b341` |
| `priority-low` | `priority-low` | `bg-priority-low` / `text-priority-low` / `border-priority-low` | `#2f68c9` | `#6fa0f5` |
| `priority-lowest` | `priority-lowest` | `bg-priority-lowest` / `text-priority-lowest` / `border-priority-lowest` | `#6b7480` | `#8e97a4` |
| `priority-track` | `priority-track` | `bg-priority-track` / `text-priority-track` / `border-priority-track` | `#c9ced6` | `#454b57` |
| `type-epic` | `type-epic` | `bg-type-epic` / `text-type-epic` / `border-type-epic` | `#7b3cc9` | `#b48cf2` |
| `type-story` | `type-story` | `bg-type-story` / `text-type-story` / `border-type-story` | `#2a7d3f` | `#5cc27a` |
| `type-task` | `type-task` | `bg-type-task` / `text-type-task` / `border-type-task` | `#2a68c4` | `#6fa0f5` |
| `type-bug` | `type-bug` | `bg-type-bug` / `text-type-bug` / `border-type-bug` | `#c73a2b` | `#f0726a` |
| `type-subtask` | `type-subtask` | `bg-type-subtask` / `text-type-subtask` / `border-type-subtask` | `#4f6b86` | `#8fa7c0` |
| `on-type` | `on-type` | `bg-on-type` / `text-on-type` / `border-on-type` | `#ffffff` | `#15171c` |
| `label-bg` | `label-bg` | `bg-label-bg` / `text-label-bg` / `border-label-bg` | `#e9ebef` | `#343944` |
| `label-text` | `label-text` | `bg-label-text` / `text-label-text` / `border-label-text` | `#3b424d` | `#d3d7de` |
| `wip-over-bg` | `wip-over-bg` | `bg-wip-over-bg` / `text-wip-over-bg` / `border-wip-over-bg` | `#fbe0de` | `#4a1f1e` |
| `wip-over-text` | `wip-over-text` | `bg-wip-over-text` / `text-wip-over-text` / `border-wip-over-text` | `#9e1f1f` | `#ffb3ad` |
| `wip-under-bg` | `wip-under-bg` | `bg-wip-under-bg` / `text-wip-under-bg` / `border-wip-under-bg` | `#fdefc8` | `#41330f` |
| `wip-under-text` | `wip-under-text` | `bg-wip-under-text` / `text-wip-under-text` / `border-wip-under-text` | `#6e4300` | `#f6d27a` |
| `flagged-bg` | `flagged-bg` | `bg-flagged-bg` / `text-flagged-bg` / `border-flagged-bg` | `#fff5d9` | `#33290f` |
| `flagged-edge` | `flagged-edge` | `bg-flagged-edge` / `text-flagged-edge` / `border-flagged-edge` | `#b07400` | `#d79c22` |
| `flagged-icon` | `flagged-icon` | `bg-flagged-icon` / `text-flagged-icon` / `border-flagged-icon` | `#b02424` | `#ff8f87` |
| `inverse-bg` | `inverse-bg` | `bg-inverse-bg` / `text-inverse-bg` / `border-inverse-bg` | `#1f232b` | `#e7e9ed` |
| `inverse-text` | `inverse-text` | `bg-inverse-text` / `text-inverse-text` / `border-inverse-text` | `#f2f3f5` | `#16181d` |
| `inverse-muted` | `inverse-muted` | `bg-inverse-muted` / `text-inverse-muted` / `border-inverse-muted` | `#b6bcc6` | `#4c535e` |
| `inverse-link` | `inverse-link` | `bg-inverse-link` / `text-inverse-link` / `border-inverse-link` | `#b4adff` | `#3f33b8` |
| `avatar-bg` | `avatar-bg` | `bg-avatar-bg` / `text-avatar-bg` / `border-avatar-bg` | `#5e6773` | `#5a6370` |
| `avatar-text` | `avatar-text` | `bg-avatar-text` / `text-avatar-text` / `border-avatar-text` | `#ffffff` | `#ffffff` |
| `code-bg` | `code-bg` | `bg-code-bg` / `text-code-bg` / `border-code-bg` | `#eff1f4` | `#1f2229` |
| `drop-bg` | `drop-bg` | `bg-drop-bg` / `text-drop-bg` / `border-drop-bg` | `#ecebfc` | `#2c2954` |
| `drop-border` | `drop-border` | `bg-drop-border` / `text-drop-border` / `border-drop-border` | `#4c3fd3` | `#a097ff` |
| `live-flash` | `live-flash` | `bg-live-flash` / `text-live-flash` / `border-live-flash` | `#e3edfd` | `#1a2a45` |

## Type classes

| class | size / line | weight | use |
| --- | --- | --- | --- |
| `text-xs` | 12 / 16 | 500 | lozenges, chip text, column counts, meta |
| `text-sm` | 13 / 18 | 400 | card titles, table cells, secondary lines |
| `text-base` | 14 / 20 | 400 | body, inputs, menus, buttons (default) |
| `text-md` | 16 / 24 | 600 | section and sprint headers, dialog titles |
| `text-lg` | 20 / 28 | 600 | page titles (board name) |
| `text-xl` | 24 / 32 | 600 | work item title on the full page and in the panel |

Weights come with the size (Tailwind v4 `--text-*--font-weight`); override with `font-medium` (500) or `font-semibold` (600). Keys and code use `font-mono`. Counts, estimates and dates add `tabular-nums`.

## Radius, shadow, layer, motion

| class | value | use |
| --- | --- | --- |
| `rounded-xs` | 3px | label chips, lozenges, kbd |
| `rounded-sm` | 4px | cards, inputs, buttons, menu items |
| `rounded-md` | 6px | menus, popovers, toasts, columns |
| `rounded-lg` | 8px | dialogs, the side panel's inner sections |
| `rounded-pill` | 999px | avatars, count badges, toggle switches |
| `shadow-raised` | hairline | cards at rest (dark: a 1px light edge instead of a shadow) |
| `shadow-drag` | lifted | the card or row being dragged |
| `shadow-overlay` | floating | menus, popovers, dialogs, toasts |
| `shadow-panel` | left edge | the work item side panel |
| `z-sticky` ... `z-tooltip` | see layout.md | stacking order |
| `motion-fast`, `motion-base`, ... | duration + standard easing | add with `transition-colors`, `transition-transform` |
| `ease-standard`, `ease-in`, `ease-out` | easing curves | when a different curve is needed |

## Rules for components

- Hover, selected and drag states change `bg-*` to `bg-hover`, `bg-selected` and add `shadow-drag`; they never darken a colour with opacity hacks.
- Status, priority and work-type colours are referenced only through their components (`StatusLozenge`, `PriorityIcon`, `WorkTypeIcon`), never directly on a screen.
- Label chips are the one place a colour comes from data; they set `--label` inline and use the formula in components.md.
- If a new text and background combination is needed, add the pair to `tokens.json`, run `contrast.py`, then use it.
