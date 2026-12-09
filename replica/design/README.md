# boardapp design system

Dense, calm, information-first. A Jira user should find the structure familiar (sidebar, board columns, compact cards, backlog with sprint containers, side panel), while the look is our own. Written 2026-12-09 from `recon.md`, `architecture.md` and `features.csv`, without screenshots (the recon used public docs only, see recon.md "Method").

## Files

| file | what |
| --- | --- |
| `tokens.json` | source of truth: light and dark colour roles, type, space, radius, shadow, motion, sizes, z-index, and 288 contrast pairs |
| `tokens.css` | the same as `--ba-*` custom properties; dark through `[data-theme="dark"]` and `prefers-color-scheme: dark` guarded by `:root:not([data-theme="light"])`; reduced-motion overrides |
| `tailwind.md` | the Tailwind v4 `@theme inline` block and custom utilities, so components write `bg-surface text-muted`, never hex |
| `components.md` | every component from recon.md plus the missing ones (filter menu, assignee filter, drop zones, label chip, banner, ...), with variants, sizes, states, tokens, keyboard and screen reader behaviour, and S-IDs |
| `layout.md` | shell sizes, breakpoints, sidebar collapse, board scrolling, panel versus page, z-index, motion |

`tokens.json`, `tokens.css` and `tailwind.md` are generated together by `gen-tokens.py` (standard-library Python) so they cannot drift: change values there, run it, then run `contrast.py`. The build step can move it into `shared/` and run `contrast.py` in CI.

## Decisions

1. **Font: Inter** (SIL Open Font License), self-hosted as the variable font. Chosen over Geist and IBM Plex Sans because it is built for small UI text: a tall x-height that keeps 13 and 14px readable on dense cards, tabular figures for estimates and counts, disambiguation alternates (`cv11` single-storey a, `ss01` open digits) that help keys like `BA-1011`, and the widest language coverage of the three. IBM Plex Sans is wider (fewer characters per 272px card), Geist is younger and tuned for display sizes. **Mono: JetBrains Mono** (OFL) for item keys, code and the query input: clear 0/O and 1/l/I, which matters for keys and queries.
2. **Accent is a placeholder**: an indigo-violet (`#4c3fd3` light, `#a097ff` dark). It is deliberately not a blue, so it does not echo the original's brand and stays apart from the blue "in progress" lozenge and the blue task icon. replica-brand replaces it; the role names (`accent`, `accent-hover`, `accent-pressed`, `accent-subtle`, `accent-text`, `focus`, `drop-border`) stay.
3. **Neutrals**: 7 greys per theme (canvas, surface, sunken, raised, hover, line, line-strong) plus two text greys. Board columns sit on `sunken` (slightly darker than the page), cards on `raised`. In dark mode the columns are darker than the page and the cards lighter, so the same depth reads in both themes.
4. **Shadows only where things float**: cards at rest have a hairline (`shadow-raised`; in dark mode a 1px light edge), and real shadows are kept for the card being dragged, menus, dialogs, toasts and the side panel.
5. **Status lozenges in sentence case with a category mark** (hollow, half, filled circle) instead of all-caps text, so the category is readable without colour and the look is ours.
6. **Own icon designs**: work types are told apart by outer shape (hexagon epic, rounded-square story, circle task, diamond bug, outline subtask); priorities are signal bars where the number of filled bars is the priority. Both stay readable in grayscale. Lucide covers every interface icon.
7. **Label chips never put text on the raw GitHub colour.** The chip mixes 20% of the label colour into the card surface and uses the theme's text colour, which passes AA for every possible hex (worst case 10.86:1 light, 6.52:1 dark, checked over a sweep of the whole RGB cube). A solid variant with black or white text (threshold at luminance 0.179, worst case 4.58:1) is there for card colour rules.
8. **Theme switching without `dark:` classes**: Tailwind's `@theme inline` points every utility at a `--ba-*` variable, so `data-theme` switches everything at runtime. Tailwind's default palette is removed (`--color-*: initial`) so raw colours cannot sneak in.
9. **Toasts and tooltips use an inverse surface** in both themes; toast icons use shape, not colour, so the inverse surface needs only three pairs.
10. **Keyboard parity for drag and drop** on cards, rows, drop zones and settings chips, with announcements in a live region, because boards are otherwise mouse-only.

## Open questions

1. **Brand accent and product mark**: waiting for replica-brand. After it lands, regenerate and rerun `contrast.py`; the `focus` and `drop-border` roles should probably follow the new accent, but if the brand colour is light (yellow, light green), `focus` needs its own darker value.
2. **Tailwind `@theme inline` with a full `--color-*: initial` reset** is the documented v4 approach, but it should be checked against the exact Tailwind version at build time (step 4 of the skill: build the primitives on a `/design` route and screenshot them in both themes).
3. **Custom work types and priorities**: GitHub issue types have their own 8 colours; the mapping to our 5 type roles (components.md, WorkTypeIcon) loses detail. If teams use many custom types, we may want 3 more neutral-ish type roles.
4. **Label chip contrast in high-contrast or forced-colors mode**: chips should fall back to `CanvasText` on `Canvas` with a border; not specified in detail yet.
5. **Days-in-column dots and card colour rules** (could-haves) are only sketched; their colours reuse existing roles, but the exact rule editor UI is not designed.
6. **Density setting**: the spec is compact by default; a "comfortable" option (card padding 12px, rows 48px) is easy to add through the size tokens if users ask.
7. **Illustrations** for empty states and the template cards are left to replica-brand; components.md uses Lucide icons in a circle until then.

## Contrast report

`python3 /Users/bazie/.claude/skills/replica-design/contrast.py replica/design/tokens.json`, final run, exit code 0. `light-` and `dark-` prefixes are the two themes; `ui` rows are icons, input borders and focus rings (3:1 needed); all other rows are text (4.5:1 needed).

```
  AAA   17.44:1  light-text               on light-bg             
  AAA   16.13:1  light-text               on light-surface        
  AAA   15.02:1  light-text               on light-surface-sunken 
  AAA   17.44:1  light-text               on light-surface-raised 
  AAA   14.33:1  light-text               on light-surface-hover  
  AAA   14.83:1  light-text               on light-surface-selected 
  AAA   16.04:1  light-text               on light-flagged-bg     
  AAA   15.42:1  light-text               on light-code-bg        
  AAA   14.62:1  light-text               on light-btn-secondary  
  AAA   13.19:1  light-text               on light-btn-secondary-hover 
  AAA   14.83:1  light-text               on light-drop-bg        
  AAA   14.78:1  light-text               on light-live-flash     
  AA     6.65:1  light-text-muted         on light-bg             
  AA     6.15:1  light-text-muted         on light-surface        
  AA     5.73:1  light-text-muted         on light-surface-sunken 
  AA     6.65:1  light-text-muted         on light-surface-raised 
  AA     5.47:1  light-text-muted         on light-surface-hover  
  AA     5.66:1  light-text-muted         on light-surface-selected 
  AA     6.12:1  light-text-muted         on light-flagged-bg     
  AAA    8.13:1  light-accent-text        on light-bg             
  AAA    7.52:1  light-accent-text        on light-surface        
  AAA    8.13:1  light-accent-text        on light-surface-raised 
  AA     6.68:1  light-accent-text        on light-surface-hover  
  AA     6.91:1  light-accent-text        on light-surface-selected 
  AAA    7.10:1  light-on-accent          on light-accent         
  AAA    8.83:1  light-on-accent          on light-accent-hover   
  AAA   10.81:1  light-on-accent          on light-accent-pressed 
  AA     5.74:1  light-on-danger          on light-danger         
  AAA    7.40:1  light-on-danger          on light-danger-hover   
  AAA    8.43:1  light-on-warning         on light-warning        
  AA     6.72:1  light-danger-text        on light-bg             
  AA     6.72:1  light-danger-text        on light-surface-raised 
  AA     5.88:1  light-danger-text        on light-danger-subtle  
  AAA    7.07:1  light-success-text       on light-bg             
  AA     6.18:1  light-success-text       on light-success-subtle 
  AAA    7.23:1  light-warning-text       on light-bg             
  AA     6.55:1  light-warning-text       on light-warning-subtle 
  AA     6.69:1  light-info-text          on light-info-subtle    
  AAA   14.78:1  light-text               on light-info-subtle    
  AAA   15.26:1  light-text               on light-danger-subtle  
  AAA   15.24:1  light-text               on light-success-subtle 
  AAA   15.80:1  light-text               on light-warning-subtle 
  AAA    8.26:1  light-status-todo-text   on light-status-todo-bg 
  AA     6.59:1  light-status-progress-text on light-status-progress-bg 
  AA     6.46:1  light-status-done-text   on light-status-done-bg 
  PASS   5.74:1  light-priority-highest   on light-bg             ui
  PASS   5.31:1  light-priority-highest   on light-surface        ui
  PASS   5.74:1  light-priority-highest   on light-surface-raised ui
  PASS   4.72:1  light-priority-highest   on light-surface-hover  ui
  PASS   4.88:1  light-priority-highest   on light-surface-selected ui
  PASS   5.28:1  light-priority-highest   on light-flagged-bg     ui
  PASS   4.39:1  light-priority-high      on light-bg             ui
  PASS   4.06:1  light-priority-high      on light-surface        ui
  PASS   4.39:1  light-priority-high      on light-surface-raised ui
  PASS   3.61:1  light-priority-high      on light-surface-hover  ui
  PASS   3.73:1  light-priority-high      on light-surface-selected ui
  PASS   4.04:1  light-priority-high      on light-flagged-bg     ui
  PASS   4.71:1  light-priority-medium    on light-bg             ui
  PASS   4.36:1  light-priority-medium    on light-surface        ui
  PASS   4.71:1  light-priority-medium    on light-surface-raised ui
  PASS   3.87:1  light-priority-medium    on light-surface-hover  ui
  PASS   4.01:1  light-priority-medium    on light-surface-selected ui
  PASS   4.33:1  light-priority-medium    on light-flagged-bg     ui
  PASS   5.32:1  light-priority-low       on light-bg             ui
  PASS   4.92:1  light-priority-low       on light-surface        ui
  PASS   5.32:1  light-priority-low       on light-surface-raised ui
  PASS   4.37:1  light-priority-low       on light-surface-hover  ui
  PASS   4.53:1  light-priority-low       on light-surface-selected ui
  PASS   4.90:1  light-priority-low       on light-flagged-bg     ui
  PASS   4.74:1  light-priority-lowest    on light-bg             ui
  PASS   4.38:1  light-priority-lowest    on light-surface        ui
  PASS   4.74:1  light-priority-lowest    on light-surface-raised ui
  PASS   3.89:1  light-priority-lowest    on light-surface-hover  ui
  PASS   4.03:1  light-priority-lowest    on light-surface-selected ui
  PASS   4.36:1  light-priority-lowest    on light-flagged-bg     ui
  PASS   6.30:1  light-type-epic          on light-bg             ui
  PASS   5.83:1  light-type-epic          on light-surface        ui
  PASS   6.30:1  light-type-epic          on light-surface-raised ui
  PASS   5.18:1  light-type-epic          on light-surface-hover  ui
  PASS   5.36:1  light-type-epic          on light-surface-selected ui
  PASS   5.80:1  light-type-epic          on light-flagged-bg     ui
  PASS   6.30:1  light-on-type            on light-type-epic      ui
  PASS   5.12:1  light-type-story         on light-bg             ui
  PASS   4.73:1  light-type-story         on light-surface        ui
  PASS   5.12:1  light-type-story         on light-surface-raised ui
  PASS   4.20:1  light-type-story         on light-surface-hover  ui
  PASS   4.35:1  light-type-story         on light-surface-selected ui
  PASS   4.71:1  light-type-story         on light-flagged-bg     ui
  PASS   5.12:1  light-on-type            on light-type-story     ui
  PASS   5.42:1  light-type-task          on light-bg             ui
  PASS   5.01:1  light-type-task          on light-surface        ui
  PASS   5.42:1  light-type-task          on light-surface-raised ui
  PASS   4.45:1  light-type-task          on light-surface-hover  ui
  PASS   4.61:1  light-type-task          on light-surface-selected ui
  PASS   4.98:1  light-type-task          on light-flagged-bg     ui
  PASS   5.42:1  light-on-type            on light-type-task      ui
  PASS   5.16:1  light-type-bug           on light-bg             ui
  PASS   4.77:1  light-type-bug           on light-surface        ui
  PASS   5.16:1  light-type-bug           on light-surface-raised ui
  PASS   4.24:1  light-type-bug           on light-surface-hover  ui
  PASS   4.39:1  light-type-bug           on light-surface-selected ui
  PASS   4.75:1  light-type-bug           on light-flagged-bg     ui
  PASS   5.16:1  light-on-type            on light-type-bug       ui
  PASS   5.56:1  light-type-subtask       on light-bg             ui
  PASS   5.14:1  light-type-subtask       on light-surface        ui
  PASS   5.56:1  light-type-subtask       on light-surface-raised ui
  PASS   4.57:1  light-type-subtask       on light-surface-hover  ui
  PASS   4.72:1  light-type-subtask       on light-surface-selected ui
  PASS   5.11:1  light-type-subtask       on light-flagged-bg     ui
  PASS   5.56:1  light-on-type            on light-type-subtask   ui
  AAA    8.49:1  light-label-text         on light-label-bg       
  PASS   7.10:1  light-focus              on light-bg             ui
  PASS   6.56:1  light-focus              on light-surface        ui
  PASS   6.11:1  light-focus              on light-surface-sunken ui
  PASS   7.10:1  light-focus              on light-surface-raised ui
  PASS   5.83:1  light-focus              on light-surface-hover  ui
  PASS   6.03:1  light-focus              on light-surface-selected ui
  PASS   6.53:1  light-focus              on light-flagged-bg     ui
  PASS   3.88:1  light-border-input       on light-bg             ui
  PASS   3.59:1  light-border-input       on light-surface        ui
  PASS   3.88:1  light-border-input       on light-surface-raised ui
  PASS   5.74:1  light-danger             on light-surface-raised ui
  AAA   14.18:1  light-inverse-text       on light-inverse-bg     
  AAA    8.25:1  light-inverse-muted      on light-inverse-bg     
  AAA    7.77:1  light-inverse-link       on light-inverse-bg     
  AA     6.30:1  light-wip-over-text      on light-wip-over-bg    
  AAA    7.44:1  light-wip-under-text     on light-wip-under-bg   
  PASS   3.38:1  light-flagged-edge       on light-surface-sunken ui
  PASS   3.61:1  light-flagged-edge       on light-flagged-bg     ui
  PASS   6.18:1  light-flagged-icon       on light-flagged-bg     ui
  AA     5.73:1  light-avatar-text        on light-avatar-bg      
  PASS   6.11:1  light-drop-border        on light-surface-sunken ui
  AA     6.91:1  light-accent-text        on light-drop-bg        
  PASS   5.76:1  light-success            on light-surface-raised ui
  AAA    7.07:1  light-success-text       on light-surface-raised 
  AAA    7.23:1  light-warning-text       on light-surface-raised 
  AAA    7.89:1  light-info-text          on light-surface-raised 
  PASS   8.49:1  light-status-todo-text   on light-btn-secondary  ui
  PASS   6.88:1  light-status-progress-text on light-btn-secondary  ui
  PASS   6.45:1  light-status-done-text   on light-btn-secondary  ui
  PASS   4.83:1  light-success            on light-btn-secondary  ui
  PASS   4.81:1  light-danger             on light-btn-secondary  ui
  PASS   7.89:1  light-info-text          on light-surface-raised ui
  PASS   5.95:1  light-accent             on light-btn-secondary  ui
  AAA   14.61:1  dark-text                on dark-bg              
  AAA   13.58:1  dark-text                on dark-surface         
  AAA   15.30:1  dark-text                on dark-surface-sunken  
  AAA   12.45:1  dark-text                on dark-surface-raised  
  AAA   11.03:1  dark-text                on dark-surface-hover   
  AAA   11.13:1  dark-text                on dark-surface-selected 
  AAA   11.79:1  dark-text                on dark-flagged-bg      
  AAA   13.10:1  dark-text                on dark-code-bg         
  AAA   11.03:1  dark-text                on dark-btn-secondary   
  AAA    9.38:1  dark-text                on dark-btn-secondary-hover 
  AAA   11.13:1  dark-text                on dark-drop-bg         
  AAA   11.82:1  dark-text                on dark-live-flash      
  AAA    7.59:1  dark-text-muted          on dark-bg              
  AAA    7.05:1  dark-text-muted          on dark-surface         
  AAA    7.95:1  dark-text-muted          on dark-surface-sunken  
  AA     6.46:1  dark-text-muted          on dark-surface-raised  
  AA     5.73:1  dark-text-muted          on dark-surface-hover   
  AA     5.78:1  dark-text-muted          on dark-surface-selected 
  AA     6.13:1  dark-text-muted          on dark-flagged-bg      
  AAA    8.04:1  dark-accent-text         on dark-bg              
  AAA    7.47:1  dark-accent-text         on dark-surface         
  AA     6.85:1  dark-accent-text         on dark-surface-raised  
  AA     6.07:1  dark-accent-text         on dark-surface-hover   
  AA     6.13:1  dark-accent-text         on dark-surface-selected 
  AAA    7.09:1  dark-on-accent           on dark-accent          
  AAA    8.64:1  dark-on-accent           on dark-accent-hover    
  AAA   10.31:1  dark-on-accent           on dark-accent-pressed  
  AA     6.33:1  dark-on-danger           on dark-danger          
  AAA    7.68:1  dark-on-danger           on dark-danger-hover    
  AAA    9.82:1  dark-on-warning          on dark-warning         
  AAA    8.06:1  dark-danger-text         on dark-bg              
  AA     6.87:1  dark-danger-text         on dark-surface-raised  
  AA     6.74:1  dark-danger-text         on dark-danger-subtle   
  AAA    9.71:1  dark-success-text        on dark-bg              
  AAA    7.38:1  dark-success-text        on dark-success-subtle  
  AAA   10.87:1  dark-warning-text        on dark-bg              
  AAA    8.15:1  dark-warning-text        on dark-warning-subtle  
  AAA    7.11:1  dark-info-text           on dark-info-subtle     
  AAA   11.82:1  dark-text                on dark-info-subtle     
  AAA   12.22:1  dark-text                on dark-danger-subtle   
  AAA   11.11:1  dark-text                on dark-success-subtle  
  AAA   10.95:1  dark-text                on dark-warning-subtle  
  AAA    8.01:1  dark-status-todo-text    on dark-status-todo-bg  
  AAA    7.08:1  dark-status-progress-text on dark-status-progress-bg 
  AAA    8.06:1  dark-status-done-text    on dark-status-done-bg  
  PASS   6.19:1  dark-priority-highest    on dark-bg              ui
  PASS   5.75:1  dark-priority-highest    on dark-surface         ui
  PASS   5.27:1  dark-priority-highest    on dark-surface-raised  ui
  PASS   4.67:1  dark-priority-highest    on dark-surface-hover   ui
  PASS   4.72:1  dark-priority-highest    on dark-surface-selected ui
  PASS   5.00:1  dark-priority-highest    on dark-flagged-bg      ui
  PASS   7.80:1  dark-priority-high       on dark-bg              ui
  PASS   7.25:1  dark-priority-high       on dark-surface         ui
  PASS   6.65:1  dark-priority-high       on dark-surface-raised  ui
  PASS   5.89:1  dark-priority-high       on dark-surface-hover   ui
  PASS   5.94:1  dark-priority-high       on dark-surface-selected ui
  PASS   6.30:1  dark-priority-high       on dark-flagged-bg      ui
  PASS   9.13:1  dark-priority-medium     on dark-bg              ui
  PASS   8.48:1  dark-priority-medium     on dark-surface         ui
  PASS   7.77:1  dark-priority-medium     on dark-surface-raised  ui
  PASS   6.89:1  dark-priority-medium     on dark-surface-hover   ui
  PASS   6.95:1  dark-priority-medium     on dark-surface-selected ui
  PASS   7.37:1  dark-priority-medium     on dark-flagged-bg      ui
  PASS   6.78:1  dark-priority-low        on dark-bg              ui
  PASS   6.31:1  dark-priority-low        on dark-surface         ui
  PASS   5.78:1  dark-priority-low        on dark-surface-raised  ui
  PASS   5.12:1  dark-priority-low        on dark-surface-hover   ui
  PASS   5.17:1  dark-priority-low        on dark-surface-selected ui
  PASS   5.48:1  dark-priority-low        on dark-flagged-bg      ui
  PASS   6.02:1  dark-priority-lowest     on dark-bg              ui
  PASS   5.59:1  dark-priority-lowest     on dark-surface         ui
  PASS   5.12:1  dark-priority-lowest     on dark-surface-raised  ui
  PASS   4.54:1  dark-priority-lowest     on dark-surface-hover   ui
  PASS   4.58:1  dark-priority-lowest     on dark-surface-selected ui
  PASS   4.86:1  dark-priority-lowest     on dark-flagged-bg      ui
  PASS   6.74:1  dark-type-epic           on dark-bg              ui
  PASS   6.27:1  dark-type-epic           on dark-surface         ui
  PASS   5.74:1  dark-type-epic           on dark-surface-raised  ui
  PASS   5.09:1  dark-type-epic           on dark-surface-hover   ui
  PASS   5.14:1  dark-type-epic           on dark-surface-selected ui
  PASS   5.44:1  dark-type-epic           on dark-flagged-bg      ui
  PASS   6.81:1  dark-on-type             on dark-type-epic       ui
  PASS   7.99:1  dark-type-story          on dark-bg              ui
  PASS   7.43:1  dark-type-story          on dark-surface         ui
  PASS   6.81:1  dark-type-story          on dark-surface-raised  ui
  PASS   6.03:1  dark-type-story          on dark-surface-hover   ui
  PASS   6.09:1  dark-type-story          on dark-surface-selected ui
  PASS   6.45:1  dark-type-story          on dark-flagged-bg      ui
  PASS   8.07:1  dark-on-type             on dark-type-story      ui
  PASS   6.78:1  dark-type-task           on dark-bg              ui
  PASS   6.31:1  dark-type-task           on dark-surface         ui
  PASS   5.78:1  dark-type-task           on dark-surface-raised  ui
  PASS   5.12:1  dark-type-task           on dark-surface-hover   ui
  PASS   5.17:1  dark-type-task           on dark-surface-selected ui
  PASS   5.48:1  dark-type-task           on dark-flagged-bg      ui
  PASS   6.85:1  dark-on-type             on dark-type-task       ui
  PASS   6.19:1  dark-type-bug            on dark-bg              ui
  PASS   5.75:1  dark-type-bug            on dark-surface         ui
  PASS   5.27:1  dark-type-bug            on dark-surface-raised  ui
  PASS   4.67:1  dark-type-bug            on dark-surface-hover   ui
  PASS   4.72:1  dark-type-bug            on dark-surface-selected ui
  PASS   5.00:1  dark-type-bug            on dark-flagged-bg      ui
  PASS   6.25:1  dark-on-type             on dark-type-bug        ui
  PASS   7.15:1  dark-type-subtask        on dark-bg              ui
  PASS   6.65:1  dark-type-subtask        on dark-surface         ui
  PASS   6.09:1  dark-type-subtask        on dark-surface-raised  ui
  PASS   5.40:1  dark-type-subtask        on dark-surface-hover   ui
  PASS   5.45:1  dark-type-subtask        on dark-surface-selected ui
  PASS   5.77:1  dark-type-subtask        on dark-flagged-bg      ui
  PASS   7.22:1  dark-on-type             on dark-type-subtask    ui
  AAA    8.01:1  dark-label-text          on dark-label-bg        
  PASS   7.07:1  dark-focus               on dark-bg              ui
  PASS   6.58:1  dark-focus               on dark-surface         ui
  PASS   7.41:1  dark-focus               on dark-surface-sunken  ui
  PASS   6.03:1  dark-focus               on dark-surface-raised  ui
  PASS   5.34:1  dark-focus               on dark-surface-hover   ui
  PASS   5.39:1  dark-focus               on dark-surface-selected ui
  PASS   5.71:1  dark-focus               on dark-flagged-bg      ui
  PASS   4.59:1  dark-border-input        on dark-bg              ui
  PASS   4.26:1  dark-border-input        on dark-surface         ui
  PASS   3.91:1  dark-border-input        on dark-surface-raised  ui
  PASS   5.27:1  dark-danger              on dark-surface-raised  ui
  AAA   14.61:1  dark-inverse-text        on dark-inverse-bg      
  AA     6.38:1  dark-inverse-muted       on dark-inverse-bg      
  AAA    7.27:1  dark-inverse-link        on dark-inverse-bg      
  AAA    8.17:1  dark-wip-over-text       on dark-wip-over-bg     
  AAA    8.46:1  dark-wip-under-text      on dark-wip-under-bg    
  PASS   7.68:1  dark-flagged-edge        on dark-surface-sunken  ui
  PASS   5.92:1  dark-flagged-edge        on dark-flagged-bg      ui
  PASS   6.51:1  dark-flagged-icon        on dark-flagged-bg      ui
  AA     6.08:1  dark-avatar-text         on dark-avatar-bg       
  PASS   7.41:1  dark-drop-border         on dark-surface-sunken  ui
  AA     6.13:1  dark-accent-text         on dark-drop-bg         
  PASS   6.83:1  dark-success             on dark-surface-raised  ui
  AAA    8.27:1  dark-success-text        on dark-surface-raised  
  AAA    9.26:1  dark-warning-text        on dark-surface-raised  
  AAA    7.48:1  dark-info-text           on dark-surface-raised  
  PASS   9.29:1  dark-status-todo-text    on dark-btn-secondary   ui
  PASS   7.84:1  dark-status-progress-text on dark-btn-secondary   ui
  PASS   8.60:1  dark-status-done-text    on dark-btn-secondary   ui
  PASS   6.05:1  dark-success             on dark-btn-secondary   ui
  PASS   4.67:1  dark-danger              on dark-btn-secondary   ui
  PASS   7.48:1  dark-info-text           on dark-surface-raised  ui
  PASS   5.34:1  dark-accent              on dark-btn-secondary   ui

  288 pairs, 0 failing AA
```
