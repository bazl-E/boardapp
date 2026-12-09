#!/usr/bin/env python3
"""Generates tokens.json, tokens.css and tailwind.md (next to this file) from one source.

Edit the colour values here, run: python3 gen-tokens.py
then: python3 ~/.claude/skills/replica-design/contrast.py tokens.json
"""
import json, sys

import os
OUT = os.path.dirname(os.path.abspath(__file__)) + "/"

LIGHT = {
    # neutrals
    "bg": "#ffffff",
    "surface": "#f5f6f8",
    "surface-sunken": "#eceef2",
    "surface-raised": "#ffffff",
    "surface-hover": "#e6e9ee",
    "surface-selected": "#ecebfc",
    "border": "#dcdfe5",
    "border-input": "#7a828e",
    "text": "#161a21",
    "text-muted": "#555d69",
    "text-disabled": "#9aa1ab",
    # accent (placeholder, replica-brand replaces)
    "accent": "#4c3fd3",
    "accent-hover": "#3f33b8",
    "accent-pressed": "#34299c",
    "accent-subtle": "#ecebfc",
    "accent-text": "#4337c4",
    "on-accent": "#ffffff",
    "focus": "#4c3fd3",
    # feedback
    "danger": "#c22a2a",
    "danger-hover": "#a52121",
    "danger-subtle": "#fdeceb",
    "danger-text": "#b02424",
    "on-danger": "#ffffff",
    "success": "#1d7448",
    "success-subtle": "#e2f4e9",
    "success-text": "#18653e",
    "warning": "#e8a600",
    "warning-subtle": "#fff3d4",
    "warning-text": "#7d4c00",
    "on-warning": "#1f1600",
    "info-subtle": "#e3edfd",
    "info-text": "#1c4f9e",
    # buttons
    "btn-secondary": "#e9ebef",
    "btn-secondary-hover": "#dde0e6",
    # status lozenges by category
    "status-todo-bg": "#e6e8ec",
    "status-todo-text": "#3b424d",
    "status-progress-bg": "#dbe7fd",
    "status-progress-text": "#1a4c9c",
    "status-done-bg": "#d9f1e2",
    "status-done-text": "#155f39",
    # priorities (icon fill)
    "priority-highest": "#c22a2a",
    "priority-high": "#cc5214",
    "priority-medium": "#a36600",
    "priority-low": "#2f68c9",
    "priority-lowest": "#6b7480",
    "priority-track": "#c9ced6",
    # work types (icon fill)
    "type-epic": "#7b3cc9",
    "type-story": "#2a7d3f",
    "type-task": "#2a68c4",
    "type-bug": "#c73a2b",
    "type-subtask": "#4f6b86",
    "on-type": "#ffffff",
    # label chip fallback (when a GitHub label has no usable color)
    "label-bg": "#e9ebef",
    "label-text": "#3b424d",
    # WIP header warnings
    "wip-over-bg": "#fbe0de",
    "wip-over-text": "#9e1f1f",
    "wip-under-bg": "#fdefc8",
    "wip-under-text": "#6e4300",
    # flagged card
    "flagged-bg": "#fff5d9",
    "flagged-edge": "#b07400",
    "flagged-icon": "#b02424",
    # inverse surfaces (toast, tooltip)
    "inverse-bg": "#1f232b",
    "inverse-text": "#f2f3f5",
    "inverse-muted": "#b6bcc6",
    "inverse-link": "#b4adff",
    # misc
    "avatar-bg": "#5e6773",
    "avatar-text": "#ffffff",
    "code-bg": "#eff1f4",
    "drop-bg": "#ecebfc",
    "drop-border": "#4c3fd3",
    "live-flash": "#e3edfd",
}

DARK = {
    "bg": "#16181d",
    "surface": "#1c1f25",
    "surface-sunken": "#111317",
    "surface-raised": "#23262e",
    "surface-hover": "#2b2f38",
    "surface-selected": "#2c2954",
    "border": "#323741",
    "border-input": "#7a8290",
    "text": "#e7e9ed",
    "text-muted": "#a3aab5",
    "text-disabled": "#646b76",
    "accent": "#a097ff",
    "accent-hover": "#b3abff",
    "accent-pressed": "#c4beff",
    "accent-subtle": "#2c2954",
    "accent-text": "#aca4ff",
    "on-accent": "#15123a",
    "focus": "#a097ff",
    "danger": "#f0726a",
    "danger-hover": "#f48b84",
    "danger-subtle": "#3d1f1f",
    "danger-text": "#ff8f87",
    "on-danger": "#2a0c0b",
    "success": "#4fc386",
    "success-subtle": "#183424",
    "success-text": "#6fd39d",
    "warning": "#f0b72f",
    "warning-subtle": "#3a2e10",
    "warning-text": "#f3c45a",
    "on-warning": "#1f1600",
    "info-subtle": "#1a2a45",
    "info-text": "#8fb7ff",
    "btn-secondary": "#2b2f38",
    "btn-secondary-hover": "#353a45",
    "status-todo-bg": "#343944",
    "status-todo-text": "#d3d7de",
    "status-progress-bg": "#1d3561",
    "status-progress-text": "#a8c7ff",
    "status-done-bg": "#173a27",
    "status-done-text": "#8fe0b2",
    "priority-highest": "#f0726a",
    "priority-high": "#f39550",
    "priority-medium": "#e3b341",
    "priority-low": "#6fa0f5",
    "priority-lowest": "#8e97a4",
    "priority-track": "#454b57",
    "type-epic": "#b48cf2",
    "type-story": "#5cc27a",
    "type-task": "#6fa0f5",
    "type-bug": "#f0726a",
    "type-subtask": "#8fa7c0",
    "on-type": "#15171c",
    "label-bg": "#343944",
    "label-text": "#d3d7de",
    "wip-over-bg": "#4a1f1e",
    "wip-over-text": "#ffb3ad",
    "wip-under-bg": "#41330f",
    "wip-under-text": "#f6d27a",
    "flagged-bg": "#33290f",
    "flagged-edge": "#d79c22",
    "flagged-icon": "#ff8f87",
    "inverse-bg": "#e7e9ed",
    "inverse-text": "#16181d",
    "inverse-muted": "#4c535e",
    "inverse-link": "#3f33b8",
    "avatar-bg": "#5a6370",
    "avatar-text": "#ffffff",
    "code-bg": "#1f2229",
    "drop-bg": "#2c2954",
    "drop-border": "#a097ff",
    "live-flash": "#1a2a45",
}

NOTES = {
    "surface-sunken": "board columns, backlog section wells",
    "surface-raised": "cards, popovers, inputs, dialogs",
    "accent": "PLACEHOLDER: replica-brand sets the final brand colour",
    "text-disabled": "disabled controls only; WCAG exempts inactive components, so it has no pair",
    "priority-track": "unfilled bars of the priority icon (decorative; the filled bars carry the meaning)",
    "on-type": "glyph inside a work-type icon",
}

def pairs_for(p):
    P = []
    def add(fg, bg, size=None):
        P.append([f"{p}-{fg}", f"{p}-{bg}"] + ([size] if size else []))
    canvases = ["bg", "surface", "surface-sunken", "surface-raised", "surface-hover", "surface-selected"]
    for c in canvases + ["flagged-bg", "code-bg", "btn-secondary", "btn-secondary-hover", "drop-bg", "live-flash"]:
        add("text", c)
    for c in canvases + ["flagged-bg"]:
        add("text-muted", c)
    for c in ["bg", "surface", "surface-raised", "surface-hover", "surface-selected"]:
        add("accent-text", c)
    for c in ["accent", "accent-hover", "accent-pressed"]:
        add("on-accent", c)
    for c in ["danger", "danger-hover"]:
        add("on-danger", c)
    add("on-warning", "warning")
    for c in ["bg", "surface-raised", "danger-subtle"]:
        add("danger-text", c)
    for c in ["bg", "success-subtle"]:
        add("success-text", c)
    for c in ["bg", "warning-subtle"]:
        add("warning-text", c)
    add("info-text", "info-subtle")
    add("text", "info-subtle")
    add("text", "danger-subtle")
    add("text", "success-subtle")
    add("text", "warning-subtle")
    for s in ["todo", "progress", "done"]:
        add(f"status-{s}-text", f"status-{s}-bg")
    icon_bgs = ["bg", "surface", "surface-raised", "surface-hover", "surface-selected", "flagged-bg"]
    for pr in ["highest", "high", "medium", "low", "lowest"]:
        for c in icon_bgs:
            add(f"priority-{pr}", c, "ui")
    for t in ["epic", "story", "task", "bug", "subtask"]:
        for c in icon_bgs:
            add(f"type-{t}", c, "ui")
        add("on-type", f"type-{t}", "ui")
    add("label-text", "label-bg")
    for c in canvases + ["flagged-bg"]:
        add("focus", c, "ui")
    for c in ["bg", "surface", "surface-raised"]:
        add("border-input", c, "ui")
    add("danger", "surface-raised", "ui")
    for c in ["inverse-text", "inverse-muted", "inverse-link"]:
        add(c, "inverse-bg")
    add("wip-over-text", "wip-over-bg")
    add("wip-under-text", "wip-under-bg")
    add("flagged-edge", "surface-sunken", "ui")
    add("flagged-edge", "flagged-bg", "ui")
    add("flagged-icon", "flagged-bg", "ui")
    add("avatar-text", "avatar-bg")
    add("drop-border", "surface-sunken", "ui")
    add("accent-text", "drop-bg")
    add("success", "surface-raised", "ui")
    # query syntax tints on the input, progress bar segments on their track, live dot
    for c in ["success-text", "warning-text", "info-text"]:
        add(c, "surface-raised")
    for s in ["todo", "progress", "done"]:
        add(f"status-{s}-text", "btn-secondary", "ui")
    add("success", "btn-secondary", "ui")
    add("danger", "btn-secondary", "ui")
    add("info-text", "surface-raised", "ui")
    add("accent", "btn-secondary", "ui")
    return P

tokens = {
    "_about": "Design tokens for boardapp. Roles stay, values change: replica-brand swaps the accent. color.light and color.dark hold the two themes (contrast.py flattens them to light-<role> and dark-<role>). Check every change with: python3 contrast.py tokens.json",
    "_notes": NOTES,
    "color": {"light": LIGHT, "dark": DARK},
    "pairs": pairs_for("light") + pairs_for("dark"),
    "font": {
        "sans": "'Inter Variable', Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        "mono": "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        "features": "'cv11', 'ss01', 'tnum' only where numbers line up (estimates, counts, dates)"
    },
    "type": {
        "xs": {"size": 12, "line": 16, "weight": 500},
        "sm": {"size": 13, "line": 18, "weight": 400},
        "base": {"size": 14, "line": 20, "weight": 400},
        "md": {"size": 16, "line": 24, "weight": 600},
        "lg": {"size": 20, "line": 28, "weight": 600},
        "xl": {"size": 24, "line": 32, "weight": 600},
        "_weights": {"regular": 400, "medium": 500, "semibold": 600, "bold": 700}
    },
    "space": [0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64],
    "radius": {"xs": 3, "sm": 4, "md": 6, "lg": 8, "pill": 999},
    "shadow": {
        "light": {
            "none": "none",
            "raised": "0 1px 1px rgba(17,20,26,.08), 0 0 1px rgba(17,20,26,.18)",
            "drag": "0 8px 16px -4px rgba(17,20,26,.22), 0 0 1px rgba(17,20,26,.30)",
            "overlay": "0 12px 28px -6px rgba(17,20,26,.22), 0 0 1px rgba(17,20,26,.28)",
            "panel": "-8px 0 24px -12px rgba(17,20,26,.22)"
        },
        "dark": {
            "none": "none",
            "raised": "0 0 0 1px rgba(255,255,255,.06)",
            "drag": "0 10px 20px -4px rgba(0,0,0,.6), 0 0 0 1px rgba(255,255,255,.10)",
            "overlay": "0 14px 32px -6px rgba(0,0,0,.65), 0 0 0 1px rgba(255,255,255,.10)",
            "panel": "-8px 0 24px -12px rgba(0,0,0,.7)"
        }
    },
    "overlay": {"light": "rgba(17,20,26,.40)", "dark": "rgba(0,0,0,.60)"},
    "motion": {
        "instant": "80ms", "fast": "120ms", "base": "180ms", "slow": "260ms",
        "ease": "cubic-bezier(.2,.8,.2,1)",
        "ease-in": "cubic-bezier(.4,0,1,1)",
        "ease-out": "cubic-bezier(0,0,.2,1)"
    },
    "size": {
        "topbar": 56, "sidebar": 240, "sidebar-collapsed": 56, "column": 272,
        "column-gap": 8, "backlog-row": 40, "control-sm": 28, "control-md": 32,
        "control-lg": 40, "panel-min": 480, "panel-ratio": 0.4, "panel-max": 960,
        "page-max": 1200
    },
    "z": {"base": 0, "sticky": 10, "column-header": 20, "sidebar": 30, "topbar": 40,
          "panel": 50, "dropdown": 60, "drag": 70, "overlay": 80, "modal": 90,
          "toast": 100, "tooltip": 110}
}

with open(OUT + "tokens.json", "w") as f:
    json.dump(tokens, f, indent=2)
    f.write("\n")

P = "--ba-"

def block(d, ind="  "):
    return "\n".join(f"{ind}{P}{k}: {v};" for k, v in d.items())

def shadows(d, ind="  "):
    return "\n".join(f"{ind}{P}shadow-{k}: {v};" for k, v in d.items())

static = []
static.append(f"  {P}font-sans: {tokens['font']['sans']};")
static.append(f"  {P}font-mono: {tokens['font']['mono']};")
for k, v in tokens["type"].items():
    if k.startswith("_"):
        continue
    static.append(f"  {P}text-{k}: {v['size']/16:.4g}rem; /* {v['size']}px */")
    static.append(f"  {P}text-{k}-line: {v['line']/16:.4g}rem; /* {v['line']}px */")
    static.append(f"  {P}text-{k}-weight: {v['weight']};")
static.append(f"  {P}space: 4px; /* base unit; the scale is 0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64 */")
for k, v in tokens["radius"].items():
    static.append(f"  {P}radius-{k}: {v}px;")
for k, v in tokens["motion"].items():
    name = k if k.startswith("ease") else "duration-" + k
    static.append(f"  {P}{name}: {v};")
for k, v in tokens["size"].items():
    unit = "" if k == "panel-ratio" else "px"
    static.append(f"  {P}size-{k}: {v}{unit};")
for k, v in tokens["z"].items():
    static.append(f"  {P}z-{k}: {v};")

css = """/* boardapp design tokens, generated from tokens.json.
   Change values in tokens.json, regenerate, then run contrast.py.
   Components never use raw hex: they use the Tailwind classes in tailwind.md,
   which point at these variables. The --ba- prefix keeps these raw values
   apart from Tailwind's own --color-* namespace (see tailwind.md). */

:root {{
  color-scheme: light;
{static_block}

  /* light theme (default) */
{light}
{light_sh}
  {P}overlay: {ov_l};
}}

/* dark theme, picked in the app (avatar menu > Theme > Dark) */
:root[data-theme="dark"] {{
  color-scheme: dark;
{dark}
{dark_sh}
  {P}overlay: {ov_d};
}}

/* dark theme from the OS setting, unless the user picked Light */
@media (prefers-color-scheme: dark) {{
  :root:not([data-theme="light"]) {{
    color-scheme: dark;
{dark_in}
{dark_sh_in}
    {P}overlay: {ov_d};
  }}
}}

/* reduced motion: durations collapse, nothing slides or scales (layout.md) */
@media (prefers-reduced-motion: reduce) {{
  :root {{
    {P}duration-instant: 1ms;
    {P}duration-fast: 1ms;
    {P}duration-base: 1ms;
    {P}duration-slow: 1ms;
  }}
}}

html {{
  font-family: var({P}font-sans);
  font-size: 16px;
  font-feature-settings: 'cv11', 'ss01';
  background: var({P}bg);
  color: var({P}text);
  -webkit-font-smoothing: antialiased;
}}

body {{
  background: var({P}bg);
  font-size: var({P}text-base);
  line-height: var({P}text-base-line);
}}
""".format(
    P=P,
    static_block="\n".join(static),
    light=block(LIGHT), light_sh=shadows(tokens["shadow"]["light"]),
    dark=block(DARK), dark_sh=shadows(tokens["shadow"]["dark"]),
    dark_in=block(DARK, "    "), dark_sh_in=shadows(tokens["shadow"]["dark"], "    "),
    ov_l=tokens["overlay"]["light"], ov_d=tokens["overlay"]["dark"],
)
with open(OUT + "tokens.css", "w") as f:
    f.write(css)

# ---- Tailwind mapping ----
TW_NAME = {
    "bg": "canvas", "surface": "surface", "surface-sunken": "sunken",
    "surface-raised": "raised", "surface-hover": "hover", "surface-selected": "selected",
    "border": "line", "border-input": "line-strong",
    "text": "fg", "text-muted": "muted", "text-disabled": "disabled",
    "accent-text": "link",
}
rows = []
theme = []
for k in LIGHT:
    tw = TW_NAME.get(k, k)
    theme.append(f"  --color-{tw}: var({P}{k});")
    rows.append((k, tw))

theme_static = []
theme_static.append(f"  --font-sans: var({P}font-sans);")
theme_static.append(f"  --font-mono: var({P}font-mono);")
for k, v in tokens["type"].items():
    if k.startswith("_"):
        continue
    theme_static.append(f"  --text-{k}: var({P}text-{k});")
    theme_static.append(f"  --text-{k}--line-height: var({P}text-{k}-line);")
    theme_static.append(f"  --text-{k}--font-weight: var({P}text-{k}-weight);")
for k in tokens["radius"]:
    theme_static.append(f"  --radius-{k}: var({P}radius-{k});")
theme_static.append("  --breakpoint-xl: 90rem; /* 1440px wide layout; md 768px and lg 1024px stay default */")
for k in ["ease", "ease-in", "ease-out"]:
    name = "standard" if k == "ease" else k.replace("ease-", "")
    theme_static.append(f"  --ease-{name}: var({P}{k});")

utilities = []
for k in tokens["shadow"]["light"]:
    if k == "none":
        continue
    utilities.append(f"@utility shadow-{k} {{ box-shadow: var({P}shadow-{k}); }}")
for k in tokens["z"]:
    utilities.append(f"@utility z-{k} {{ z-index: var({P}z-{k}); }}")
for k in ["instant", "fast", "base", "slow"]:
    utilities.append(f"@utility motion-{k} {{ transition-duration: var({P}duration-{k}); transition-timing-function: var({P}ease); }}")
utilities.append(f"@utility bg-overlay {{ background-color: var({P}overlay); }}")
utilities.append(f"@utility focus-ring {{ outline: 2px solid var({P}focus); outline-offset: 2px; }}")
utilities.append(f"@utility focus-ring-inset {{ outline: 2px solid var({P}focus); outline-offset: -2px; }}")
utilities.append(f"@utility w-column {{ width: var({P}size-column); flex: none; }}")
utilities.append(f"@utility w-sidebar {{ width: var({P}size-sidebar); }}")
utilities.append(f"@utility w-sidebar-collapsed {{ width: var({P}size-sidebar-collapsed); }}")
utilities.append(f"@utility h-topbar {{ height: var({P}size-topbar); }}")
utilities.append(f"@utility h-row {{ height: var({P}size-backlog-row); }}")
utilities.append(f"@utility w-panel {{ width: clamp(var({P}size-panel-min), 40vw, var({P}size-panel-max)); }}")

table = "\n".join(f"| `{k}` | `{tw}` | `bg-{tw}` / `text-{tw}` / `border-{tw}` | `{LIGHT[k]}` | `{DARK[k]}` |" for k, tw in rows)

md = """# Tailwind CSS v4 mapping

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

@theme inline {{
  --color-*: initial;
  --color-transparent: transparent;
  --color-current: currentColor;

{theme}

  --font-*: initial;
{theme_static}
}}

/* non-colour tokens that need dark-mode or reduced-motion overrides, as utilities */
{utilities}

/* one focus style for the whole app */
@layer base {{
  :focus-visible {{ outline: 2px solid var(--ba-focus); outline-offset: 2px; }}
  ::selection {{ background: var(--ba-accent-subtle); color: var(--ba-text); }}
}}
```

Spacing keeps Tailwind's default `--spacing: 0.25rem` (4px), which is our base: `p-1` 4px, `gap-2` 8px, `px-3` 12px, `p-0.5` 2px, `gap-1.5` 6px.

## Colour classes

The role name in `tokens.json` is on the left; the Tailwind name is shorter where the role name would read badly as a class (`bg-bg`, `text-text`, `border-border`).

| token role | Tailwind name | example classes | light | dark |
| --- | --- | --- | --- | --- |
{table}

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
""".format(theme="\n".join(theme), theme_static="\n".join(theme_static),
           utilities="\n".join(utilities), table=table)
with open(OUT + "tailwind.md", "w") as f:
    f.write(md)
print("ok", len(tokens["pairs"]), "pairs")
