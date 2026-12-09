# UI review (UI polish worker, 2026-12-09)

Screenshots: `e2e/visual/shots.spec.ts` (tag `@visual`, skipped in the normal suite; run with `VISUAL=1`, or write
`before` / `after` into `e2e/artifacts/ui/RUN`). Every screen at 1440x900, 1280x800, 1024x768 and 375x812, light and
dark, into `e2e/artifacts/ui/before/` and `e2e/artifacts/ui/after/` (gitignored). A file name ending in `-HSCROLL`
means the page itself scrolled sideways at that size.

Not shot: sign in (the mock is always signed in, so `/` redirects at once) and connected apps (`/settings/apps` did
not exist yet when the shots ran; the MCP worker is building it).

Status: **fixed** (in the after shots), **left** (with the reason).

| # | Screen | Viewport | Problem | Fix | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Settings (all) | all | No settings navigation on the board page; elsewhere a thin tab row under a breadcrumb, squeezed beside the title on Board (Board / Priorities / Labels in the top right next to Save) | New `settings/+layout.svelte`: a left "Space settings" menu (Details, Board, Workflow, Priorities, Labels, Fields, Automation, Import) with icons, 224px, active item highlighted; a scrolling tab strip with 40px targets on phones. `SettingsTabs` is now an empty placeholder | fixed |
| 2 | Settings (all) | all | Title row and Save button scroll away; no page description; Save sits on the same line as unrelated links | `.settings-head`: title bar with h1, one-line description and actions on the right, bottom border. While there are unsaved changes it pins to the top (`.pinned`, with a shadow) so Save stays in reach; otherwise it scrolls away and covers nothing (an always-sticky bar hid the status chips during drags) | fixed |
| 3 | Settings (all) | 1440, 1280 | Content runs the full width; lines too long to scan | Content held to a 960px column (`.settings-main`), the board columns editor opts out (`.settings-wide`) | fixed |
| 4 | Board settings | 1280, 1024 | Column cards 240px with 28px inputs, Min / Max labels inline before the inputs | Cards 272px (the board's column width), 12px padding, labels above 32px inputs, Min and Max side by side with 12px gap, "None" placeholder, tabular numbers, column name tooltip | fixed |
| 5 | Board settings | 1280, 1024 | "Unmapped statuses" at the end of the column strip, cut off at the right edge, page scrolled sideways | Unmapped statuses is its own full-width strip right under the columns (heading, chips in a wrapping row, note); the column strip scrolls sideways on its own, the page never does. A right-hand panel was tried first and left only 1.5 columns visible at 1280. F03-H1 now scrolls the column into view before its drag (the taller, roomier editor put it above the viewport); the drag and the checks are unchanged | fixed |
| 6 | Board settings | 1280 | Columns heading, description and Add column on one cramped line | Heading and description stacked, Add column aligned right | fixed |
| 7 | Details settings | all | Space rename hard to find; "Remove from the app" box is the only danger styling | Space title "..." menu: "Rename space" (opens Details with the name field focused and selected) and "Space settings"; the space tab "Space settings" now opens Details first. Danger zone section heading, action row with description left and button right | fixed |
| 8 | Workflow settings | 1280, 1024 | "Applies to" and "Add a workflow for a work type" selects cut their own text ("All work types (space workflo") | Selects size to their content (`w-auto max-w-full`) | fixed |
| 9 | Fields settings | 1280 | Work types are loose text lines unlike the fields table above; the Add button is 28px next to 32px inputs | Bordered, divided list with 40px rows and truncated names; Add work type is a 32px button aligned with the inputs | fixed |
| 10 | Fields settings | all | Description repeated the paragraph under it | Title bar description says what the page holds | fixed |
| 11 | Board | 1024 | Column header: "14 pts" and "min 1 · max 4" wrap onto two lines, header looks broken | Points pill and WIP text never wrap; the column name truncates first (with a tooltip) | fixed |
| 12 | Item panel | 1280, 1024 | Panel header: APP-1 and APP-7 keys wrap under their icons and overlap the copy, share and Watch buttons; "Viewing now" wraps | The header row wraps (breadcrumb on its own line when the panel is narrow); keys never wrap; space name truncates with a tooltip; "Viewing now" text only from 1440px (avatars and the group label stay) | fixed |
| 13 | Item page | 1280 | Details fields have three different widths (story points 96px, due date 160px, "None" select 70px) | Story points, due date and the affects versions select fill the field column like the selects around them | fixed |
| 14 | Notifications menu | 375 | Menu opens off the left edge ("tifications", the first tab cut) | `Menu` keeps every dropdown 8px inside the viewport (measures once when it opens) | fixed |
| 15 | List | 375 | Toolbar (Hide done, Children under parents, grouping, Columns) on one line: the page scrolls sideways | Toolbar wraps, title on its own line on phones | fixed |
| 16 | Filters | 375 | Page scrolls sideways by a few pixels; the table already scrolls in its own frame | `main` got `min-w-0`, but the after shot still reports a sideways scroll; the cause is outside `main` and was not found in time | left |
| 17 | All | 375 | Buttons, inputs and icon buttons 32px on phones (layout.md asks for 40px touch targets) | `.btn`, `.input`, `.icon-btn` are 40px below 640px (`.btn-sm` and explicit sizes unchanged) | fixed |
| 18 | Space header | all | Share and "..." buttons 28px with 14px icons, next to a 24px avatar | 32px buttons, 16px icons; space name has a tooltip when truncated | fixed |
| 19 | Command palette | 375 | Placeholder "Jump to a space, item key or filter, or typ..." cut off | Copy change left to the SHELL owner (tests may match the placeholder) | left |
| 20 | Automation settings | all | Same header issues as the other settings pages | Re-read last (SECURITY owns it): same sticky title bar and description; the left menu comes from the layout | fixed |
| 21 | Reports | 1280 | Chart axis labels about 9px, below the 12px minimum; "Now by category" card wraps its numbers mid-phrase | REPORTS owns these pages and is still building them; noted for them | left |
| 22 | Create dialog | 375 | The Create button has no text on phones, so the shot opened the inline create instead; not a defect | none | n/a |
| 23 | Backlog | 1280 | Epic lozenges truncate ("SIGN-IN AND AC...") | Already truncate with the full name in the tooltip; acceptable | n/a |
