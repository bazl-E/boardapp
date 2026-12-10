# Live recon gap analysis (2026-12-10)

Source: the second Jira recon in `/Users/bazie/Downloads/Books/screen_shot/replica` (features.csv, 198 rows, `#` = CSV line number minus 1). Every row was checked against the code in this repo, not only against our `replica/features.csv`.

Counts: **86 done, 67 partial, 34 missing, 5 skip, 6 ask** (198 rows). Since then the owner chose to build row 54 (modal layout option), rows 91 and 189 (work log and time tracking, batch G) and rows 110 and 148 (bulk merge and onboarding cards, batch H), and to skip row 140 (global fields table), so 39 missing, 6 skip and 0 ask.

Path shorthands used in the table:

| short | path |
|---|---|
| BP | `app/src/routes/s/[key]/board/+page.svelte` |
| BL | `app/src/routes/s/[key]/backlog/+page.svelte` |
| LP | `app/src/routes/s/[key]/list/+page.svelte` |
| SL | `app/src/routes/s/[key]/+layout.svelte` (space header, tabs, sidebar) |
| SB | `app/src/routes/s/[key]/settings/board/+page.svelte` |
| SD | `app/src/routes/s/[key]/settings/details/+page.svelte` |
| SF | `app/src/routes/s/[key]/settings/fields/+page.svelte` |
| SW | `app/src/routes/s/[key]/settings/workflow/+page.svelte` |
| CARD | `app/src/lib/board/Card.svelte` |
| IV | `app/src/lib/item/ItemView.svelte` |
| CD | `app/src/lib/item/CreateDialog.svelte` |
| ME | `app/src/lib/item/MarkdownEditor.svelte` |
| FB | `app/src/lib/filters/FilterBar.svelte` |
| FP | `app/src/lib/filters/FilterPopover.svelte` |
| BB | `app/src/lib/backlog/BulkBar.svelte` |
| SR | `app/src/routes/search/+page.svelte` |

## 1. Feature table

| # | feature | status | evidence | missing | effort |
|---|---|---|---|---|---|
| 1 | Board with one column per status group and live counts | done | BP:553-582 (count and points per header); e2e board.spec.ts F06-H1, F06-H20 | | |
| 2 | Card shows summary / labels / type icon / key / priority / assignee | done | CARD:84-118 (summary clamps at 2 lines, Jira 3) | | |
| 3 | Column footer + to create in that column | done | BP:621-640 Create button per column | | |
| 4 | Inline composer with work type / due date / assignee pickers and Enter | partial | BP:356-380 (title only, type fixed to Task) | Add work type, assignee and due date pickers to the column composer; Enter creates and keeps the composer open for the next item. | M |
| 5 | Insert a new card between two cards | missing | positionBetween exists in app/src/lib/item/actions.ts | Show a hover "+" between two cards that opens the composer there and creates the item ranked between its neighbours. | M |
| 6 | Drag a card to another column to change status | done | BP:317-354; e2e F06-H2, F06-E2 | | |
| 7 | Drag to reorder cards inside a column | done | BP:342-353; e2e F06-H3 | | |
| 8 | Card hover actions: edit pencil and ... menu | partial | BP:221-228 (right-click menu only) | Show a pencil and a ... button on card hover and keyboard focus that open the inline title edit and the card menu. | S |
| 9 | Inline edit of a card summary with save / cancel | missing | only on backlog rows (BL:570 Edit summary) | Inline title editor on the board card with Save / Cancel, Enter saves, Escape cancels. | S |
| 10 | Card actions menu (move / status / copy link / key / link / parent / cover / labels / flag / archive / delete) | partial | BP:240-265 (open, copy link, assign to me, top / bottom, move to column) | Add Copy key, Link, Change parent, Labels, Flag / unflag, Archive and Delete to the card menu, reusing the item view actions. | M |
| 11 | Copy key of a work item | done | app/src/lib/share/ShareMenu.svelte; e2e share.spec.ts SH-4 | | |
| 12 | Card cover image (Select cover) | partial | app/src/lib/board/CardCover.svelte (first image attachment, board setting cardCovers) | Let people pick which image attachment is the cover (marker in the issue body) and remove it. | S |
| 13 | Flag a card | done | CARD:78,105; IV:380-404; e2e F10-H2 | | |
| 14 | Collapse a column to a vertical strip and expand it | done | BP:76-87, 555-560; e2e board-round3.spec.ts | | |
| 15 | Column menu: set limit / move right | partial | limits and order only in SB:337-375 | A ... menu on the board column header with Set limit, Move left / right and Rename (admins; writes the board config). | S |
| 16 | Empty column shows a + slot | done | BP:617-619 "Drop work here", BP:637 Create | | |
| 17 | Horizontal board scroll with a minimap | missing | | When columns overflow, show a small minimap with a draggable viewport box under the board. | M |
| 18 | Search board text filter with clear button | partial | FB:75-78 (no clear button in the box); Clear filters FB:106; e2e F11-H1 | Add an x button inside the search box that clears only the text. | S |
| 19 | Filter by assignee avatar with count badge and Clear filters | done | FB:85-108; e2e F11-H2, F11-H8 | | |
| 20 | Filter popup Basic tab: pinned fields / values / search / counts / clear | partial | FP:265-327 (pins, value search, Clear all) | Show the number of matching items next to each value. | S |
| 21 | Filter popup: reorder / pin / unpin fields and Add field | done | FP:277-308; app/src/lib/filters/fields.ts; e2e filters-jira.spec.ts | | |
| 22 | Filter popup Advanced tab: rule builder over 49 fields | partial | FP:328-359 (10 fields, is / is not) | Add more fields (dates, text, points, components, custom fields) and operators (contains, before / after, greater / less, is empty). | M |
| 23 | Filter popup JQL tab with syntax help | done | FP:360-367 with app/src/lib/query/QueryInput.svelte autocomplete and error text; shared/test/query.test.ts | | |
| 24 | Swimlanes by assignee / epic / labels / priority / subtask / team / work type | partial | app/src/lib/board/swimlanes.ts (assignee, epic, story, query); swimlanes.test.ts | Add lanes by priority, work type and label (team has no GitHub field). | S |
| 25 | Swimlane header with collapse / avatar / count | done | BP:504-516 | | |
| 26 | Group menu Recents and Clear selection | partial | BP:445-454 (None clears) | Remember the last three groupings per person and list them as Recents in the Group menu. | S |
| 27 | Board insights side panel | partial | insights exist only on the backlog (BL:670-696) | Insights side panel on the board: sprint progress, workload per assignee, items stuck longest (days in column). | M |
| 28 | View settings: hide done items after N days | done | app/src/lib/board/kanban.ts hideDoneDays; SB:472-480; BP:461-465 | | |
| 29 | View settings: column size fixed or flexible | missing | columns use fixed `w-column` (BP:562) | View option for flexible columns that share the board width, saved in the board config. | S |
| 30 | View settings: scroll within columns or whole board | missing | columns always scroll on their own (BP:600) | View option to scroll the whole board instead of each column. | S |
| 31 | View settings: choose which fields show on cards | partial | SB:518-545 extra card fields; app/src/lib/board/cards.ts | Toggles to hide the default card fields (labels, priority, due date, sub-task count, epic, points, assignee). | S |
| 32 | Save or reset view when it differs from the saved one | missing | view state is only in the URL and localStorage | Save the current search / filters / grouping / collapsed columns as the board's shared view (config) and show Reset when the current state differs. | M |
| 33 | Stand-up mode | missing | | Full-screen board with a stand-up panel that steps through assignees one at a time (filters the board to each person), optional timer. | M |
| 34 | Board full screen | missing | | Button that hides the top bar, sidebar and space header (Fullscreen API); Escape returns. | S |
| 35 | Configure columns: hidden statuses lane | done | SB:380 Unmapped statuses | | |
| 36 | Configure columns: column menu set limit / move / remove | done | SB:337-375; e2e F03-H1, F03-H3, F03-E3 | | |
| 37 | Configure columns: status menu move / hide | done | SB status chips drag between columns and to Unmapped; e2e F03-H1 | | |
| 38 | Configure columns: add status (search or create) | done | SB:400-445 New status with category; e2e F03-H2 | | |
| 39 | Configure columns: create column inline | done | SB:123, 340 Add column | | |
| 40 | Configure columns: status chips show which work types use them | missing | per-type workflows exist (workflow.byType) | On each status chip list the work types whose workflow uses that status. | S |
| 41 | Configure columns: Publish applies to everyone | done | SB saves the shared space config (GitHub Project README) | | |
| 42 | Workflow editor diagram with statuses and transitions | missing | SW is a from-to grid only | Draw statuses as nodes and allowed moves as arrows (SVG, automatic layout) from the workflow config; editing stays in the grid at first. | L |
| 43 | Global transitions (any status to this status) | done | SW Any status row; shared workflow.test.ts | | |
| 44 | Workflow text view table | done | SW from-to grid | | |
| 45 | Workflow: add status / add transition / add rule | done | SW and app/src/lib/item/WorkflowRulesSection.svelte; e2e item-round4 I4-2 to I4-5 | | |
| 46 | Workflow: zoom / pan / minimap / keyboard move | missing | depends on row 42 | Zoom, pan, fit to screen and arrow-key node moves in the workflow diagram. | M |
| 47 | Custom (quick) filters per board with name / description / query | done | SB:453-470; app/src/lib/filters/CustomFilters.svelte; e2e F11-H7 | | |
| 48 | Space tabs with set default / rename / reorder | partial | SD Tabs section (order, hide); app/src/lib/settings/tabs.ts | Pick the default tab a space opens on and rename tabs (labels in the space config). | S |
| 49 | Add a view to the space tabs (List / Backlog / Calendar / Archived / Attachments / Releases) | partial | fixed TAB_IDS in app/src/lib/settings/tabs.ts; archived only in app/src/lib/item/ArchivedDialog.svelte | Add Archived items and Attachments as optional tabs listing them across the space (Calendar stays excluded). | M |
| 50 | Space menu: star / add people / template / background / settings / archive / delete | partial | SL:236-246 (rename, settings, search); app/src/lib/settings/SaveAsTemplate.svelte; Remove in SD danger zone | Add Star space (D1), Save as template and Remove to the menu, a background colour, and "Manage access on GitHub" as the add-people link. | S |
| 51 | Share a space and see space access | partial | SL:235 copy board link | Share dialog that lists who has access with their repo role (members route) and links to the GitHub access page. | S |
| 52 | Keyboard shortcuts dialog (?) | done | app/src/lib/shell/ShortcutsDialog.svelte; e2e keyboard.spec.ts | | |
| 53 | Keyboard C / slash / J K / O / A / I / M / D / W / L / . | done | IV:319-370; BP:283-308; e2e KB-1, KB-2 (status is s here) | | |
| 54 | Work item opens in a modal from the board | missing | we open a side panel (app/src/lib/item/ItemPanel.svelte) | Owner decided 2026-12-10: add a per-person layout choice, side panel (default) or a centered modal over a dimmed board; built after batch B merges, since both touch ItemPanel. | S |
| 55 | Work item sidebar (resizable) with new tab / expand / close | partial | ItemPanel.svelte fixed width; IV:995-997 GitHub, full page, close | Drag handle to resize the panel, width saved per person. | S |
| 56 | Work item full page at /browse/KEY | done | app/src/routes/browse/[key]; e2e F06-H12 | | |
| 57 | Inline-editable title | done | IV:115-131; e2e F06-H5, F06-E3 | | |
| 58 | Status button dropdown with lozenges | done | IV:702-711; e2e F06-H7 | | |
| 59 | Status menu extras: add status / edit status / view workflow | missing | | Add View workflow (link to SW) and, for admins, Add / Edit status (link to SB Statuses) at the end of the status menu. | S |
| 60 | Change work type from the breadcrumb icon | partial | only in bulk (BB:203 PATCH type) | Make the type icon in the item breadcrumb a menu that changes the work type (same PATCH /items/:iid). | S |
| 61 | Set parent (epic) from the breadcrumb | done | IV:832-837 Parent field; breadcrumb shows the parent IV:934-938 | | |
| 62 | Restrict a work item to roles | skip | | GitHub cannot hide an issue from people with repo access. | |
| 63 | Watch / stop watching / list and add watchers | done | IV:946-950; app/src/lib/item/SocialBar.svelte; e2e IR-9 | | |
| 64 | Share a work item | done | ShareMenu.svelte, app/src/lib/item/ShareDialog.svelte; e2e share.spec.ts | | |
| 65 | More actions: flag / vote / parent / clone / move / archive / delete | done | IV:953-993; SocialBar.svelte votes; e2e item-round3.spec.ts (log work is rows 91 and 189, cover row 12) | | |
| 66 | Print and export a work item | missing | print exists only for reports | Print button with a print stylesheet for the item page, and Export as Markdown / CSV / JSON (no Excel, Word or XML). | S |
| 67 | Quick add menu: subtask / link / attachment / web link | done | IV:1031-1045; app/src/lib/item/WebLinks.svelte | | |
| 68 | Subtasks section with inline add and choose existing | partial | IV:442-460, 1088-1095 inline add | "Choose existing" picker that makes an existing item a child (POST /items/:iid/children exists). | S |
| 69 | Linked work items with inline link form | done | IV:1099-1125; e2e F10-H1 | | |
| 70 | Link types incl. duplicates / is duplicated by | partial | IV:1033-1040 (blocks, relates, clones, causes); duplicate only as a close reason IV:718 | A "duplicates / is duplicated by" link that does not close the item (body markers, like clones). | S |
| 71 | Create a linked work item from the link form | missing | | "Create new" in the link form opens the create dialog and links the new item with the chosen kind. | S |
| 72 | Web links | done | WebLinks.svelte | | |
| 73 | Attachments | done | app/src/lib/attachments/AttachmentList.svelte; e2e attachments.spec.ts | | |
| 74 | Details panel fields | done | IV:794-916 (assignee, priority, parent, due, labels, start, reporter, sprint, points); e2e KB-3 | | |
| 75 | Assignee picker with search / unassigned / automatic | partial | IV:809-826 plain select and Assign to me; component lead auto-assign on create | Searchable person picker with Unassigned and Automatic (component lead) entries. | S |
| 76 | Priority picker with five levels and icons | done | IV:863-871; app/src/lib/ui/PriorityIcon.svelte | | |
| 77 | Parent picker with show done items | partial | IV:834-837 select of all items | Searchable parent picker that hides done items unless Show done is ticked. | S |
| 78 | Date fields with input and calendar | done | IV:872-874, 912-914 | | |
| 79 | Labels multi-select with create | done | app/src/lib/ui/LabelPicker.svelte; IV:829-831 | | |
| 80 | Pin a field to the top | done | IV:199-217, 787-792; e2e I4-9 | | |
| 81 | Collapsible details / development / automation sections | done | IV:1169-1257 | | |
| 82 | Created and updated times in the footer | done | IV:1258-1260 | | |
| 83 | Rich text description editor | partial | ME (Markdown textarea with Preview) | Formatting toolbar over the Markdown textarea (GitHub stores Markdown, so no WYSIWYG). | M |
| 84 | Editor text styles (normal / H1-H6) with shortcuts | missing | | Text style menu that writes heading prefixes, with Ctrl/Cmd+Alt+0..6. | S |
| 85 | Editor insert menu | missing | | Insert menu: table, quote, divider, code block, collapsible section (details tag), date, task item, mention, work item key; panel and decision as styled quotes. | M |
| 86 | Editor bold / lists / colour / code / emoji / link / undo / redo | partial | ME:58-66 (native undo, Ctrl+Enter) | Toolbar buttons and Ctrl/Cmd+B / I / K / Shift+7 / Shift+8, emoji picker; colour cannot be kept (GitHub strips it). | M |
| 87 | @mentions that notify | done | ME:40-56; worker notify.test.ts mentions | | |
| 88 | Activity tabs all / comments / history | done | IV:1128-1164; e2e KB-3 (work log is row 91) | | |
| 89 | Activity sort newest or oldest first | missing | IV:1156 always newest first | Newest / oldest toggle in the Activity header, saved per person. | S |
| 90 | History entries with old and new values | partial | ItemDetail.timeline is StatusChange[] only (shared/src/domain.ts:380; IV:737-747) | Worker reads more timeline events (assigned, labeled, renamed, milestoned, closed / reopened, parent) and the History tab shows from and to for each. | M |
| 91 | Work log list and empty state | missing | | Owner decided 2026-12-10: build (batch G). Work log tab in Activity listing entries (who, when, time, note) with edit and delete; empty state with Log time. | M |
| 92 | Comments with reply / like / reactions / edit / delete / copy link | partial | IV:749-785 | Reply: quotes the comment, mentions its author and shows the reply indented (marker in the body; GitHub has no threads). | S |
| 93 | Comment quick-reply starters and M to comment | partial | IV:362-365 M key, hint IV:1143 | Starter chips under the empty comment box that fill in a short reply. | S |
| 94 | Suggested mention chip in the comment box | missing | | Chip that suggests mentioning the assignee or reporter and inserts the @mention. | S |
| 95 | Create dialog: space / type / summary / description / fields / create another | done | CD; e2e F08-H1 to F08-H7, F08-E2 | | |
| 96 | Create dialog space picker with recent and all spaces | partial | CD:208-213 plain select | Searchable picker with Recent spaces (from recent views) above All spaces. | S |
| 97 | Create dialog type picker | done | CD:214-222 | | |
| 98 | Create dialog view modes condensed / full / floating | missing | | Per-person mode: full modal (now), compact modal with "More fields", or a docked floating panel. | M |
| 99 | Create dialog full view with every field | partial | CD (status, attachments, environment); reporter is the GitHub author | Linked items field (kind and item) applied after create. | S |
| 100 | Create dialog: hide unused fields / always open in view / configure fields | missing | | Per-person "hide fields I do not use" (localStorage) and a link to Field layout settings. | S |
| 101 | List columns incl. reporter / resolution / created | partial | app/src/lib/list/columns.ts:7-21 | Add Reporter, Resolution and Created columns. | S |
| 102 | Done keys struck through | done | LP:406 | | |
| 103 | Sort by clicking a header | done | LP:349-352; list.test.ts | | |
| 104 | Column header menu: sort / move / remove / resize | partial | LP:338-353 click to sort, drag to move | Header ... menu (sort asc / desc, move left / right, remove) and drag-to-resize widths saved with the columns. | S |
| 105 | Column picker with about 40 fields | partial | 13 columns in columns.ts | Add components, affects versions, start date, created, resolved, watchers, votes, link count, sub-task progress and custom fields. | M |
| 106 | Inline edit in every cell | partial | LP:213-242 (status, priority, assignee, points) | In-place editing of summary, due and start dates, labels, sprint, parent and fix version. | M |
| 107 | Row ... menu | missing | no row menu or context menu on the list | Row actions menu and right-click: open, comment, rank top / bottom, add sub-task, convert, move, clone, archive, delete, link. | M |
| 108 | Row check boxes and select all | done | LP:334-336, 392-394 | | |
| 109 | Bulk bar: edit / status / watch / delete | done | BB:199-246; e2e F12-H1, F12-H2, BW-5 (merge is row 110) | | |
| 110 | Bulk merge work items | missing | | Owner decided 2026-12-10: build (batch H). Select items, pick the one to keep; it gets the others' descriptions appended, their labels, assignees, sub-issues and links, and one comment listing what was merged; the others are closed as duplicates of it with a comment linking there. Confirm dialog shows every change first. | M |
| 111 | Group list rows with + per group | partial | app/src/lib/list/view.ts:9-16 (status, assignee, type, priority, sprint) | Group by labels and by due / created date buckets, and a "+" on each group header that creates with that value. | S |
| 112 | Save list for everyone or reset | missing | columns per person in localStorage (LP:143-161) | Save columns, sort, grouping, hide done and hierarchy as the space's shared list view (config); personal changes show Save / Reset. | M |
| 113 | Hide done work items toggle | done | LP:297; e2e LV-1 | | |
| 114 | Show hierarchy toggle | done | LP:298; e2e LV-1 | | |
| 115 | Format rules: colour rows or cells | missing | | Rules (field, condition, value, colour, row or cell) kept with the shared list view and applied client-side. | M |
| 116 | Chart of the current list | missing | | Chart button: bar, pie or table count by a chosen column over the filtered rows (reuse app/src/lib/reports/BarChart.svelte). | M |
| 117 | Inline create row at the bottom of the list | done | LP:489-504; e2e LV-2 | | |
| 118 | Load more with count | partial | FB:108 count shown only when filtered; all rows render | Always show "n of m" and render rows in pages of 50 with Load more. | S |
| 119 | Export list or search results | partial | SR:91-115 CSV export; list only copies rows (LP:87-95) | CSV export on the list with the shown columns and filtered rows. | S |
| 120 | Import work items from CSV | done | app/src/routes/s/[key]/settings/import; e2e SP3-I1 | | |
| 121 | Global search with recent items and suggestions | partial | app/src/lib/shell/TopBar.svelte:96-99 submit only; CommandPalette.svelte jumps to keys | Dropdown under the top search box with recently viewed items (app/src/lib/foryou/recent.ts) when empty. | M |
| 122 | Global search results as you type and query shortcut | partial | SR has a query mode | Live results in the same dropdown (loaded items first, then server, debounced) and a "Search with a query" link to /search?mode=query. | M |
| 123 | All work page basic mode with chips | done | SR basic mode with FP; e2e search-wave2.spec.ts | | |
| 124 | Query mode with autocomplete | done | QueryInput.svelte; shared/test/query.test.ts | | |
| 125 | Run a query and see a count | done | SR:231 "n results"; worker search.test.ts | | |
| 126 | Save filter with name / description / viewers / editors | partial | app/src/lib/filters/SaveFilterDialog.svelte (name, star, space); share to a space on the filters page | Description field, and choose who can view (space or people) and edit (owner plus named editors in D1). | S |
| 127 | Default filters | missing | | Built-in filters on the search and filters pages: My open work, Reported by me, All, Open, Done, Viewed / Created / Resolved / Updated recently. | S |
| 128 | Filters directory with empty state | done | app/src/routes/filters/+page.svelte:165 | | |
| 129 | For you page with assigned / starred / worked on / viewed | partial | app/src/routes/for-you/+page.svelte (assigned, recently viewed, starred filters) | Tabs instead of sections, and a Worked on list (GitHub search involves:@me, recently updated). | S |
| 130 | Recent flyout grouped by day | missing | data in app/src/lib/foryou/recent.ts | Recent menu in the top bar with viewed items grouped Today / Yesterday / Earlier. | S |
| 131 | Starred flyout and star toggle | partial | starred filters in SL:164-178 and for-you | Star items and spaces (D1) and a Starred menu in the top bar. | M |
| 132 | Notifications panel with direct / watching / unread | done | app/src/lib/notifications/Bell.svelte; e2e inbox-filters.spec.ts | | |
| 133 | Summary page KPI tiles | missing | no Summary tab | Summary tab with tiles: completed, updated, created in the last 7 days and due soon, from the loaded items. | M |
| 134 | Summary status overview donut | missing | | Donut of items per status category on the Summary tab. | S |
| 135 | Summary recent activity feed | missing | | Feed of recent changes in the space (recent items' timelines, or the live hints logged in D1). | M |
| 136 | Summary priority / types of work / team workload | missing | report charts exist in app/src/lib/reports | Bars per priority, per work type and per assignee on the Summary tab. | S |
| 137 | Work types with icons and levels | partial | SF Work types (level); app/src/lib/settings/OrgWorkTypes.svelte; app/src/lib/ui/TypeIcon.svelte fixed icons | Pick an icon (our own set) per work type, stored in the config. | S |
| 138 | Work type field layout: sections / hide when empty / required | partial | app/src/lib/item/FieldLayoutSection.svelte (order and hidden per type) | Required (checked in create and on transitions), Hide when empty, and main column vs Details placement. | M |
| 139 | Custom fields of 13 types | partial | SF: text, number, date, single select (GitHub Project field types) | Paragraph, checkbox, URL, people, multi labels, formula, dependent dropdown and time stamp, stored as Project TEXT fields with a type hint in the config. | L |
| 140 | Global fields table | skip | fields are per space (per GitHub Project) | Owner decided 2026-12-10: skip. GitHub Project fields belong to one Project, so a table could only list and copy fields; each space's Fields page covers it. Revisit if there are many spaces. | |
| 141 | Feature toggles: sprints / estimation / standups | partial | SD Features section (backlog, sprints, estimation, releases, components) | Stand-ups toggle that turns on stand-up mode (row 33). | S |
| 142 | Popover motion: slide up 8 px + fade 150 ms | missing | app/src/lib/ui/Menu.svelte and FP have no enter animation | 150 ms fade plus 8 px rise for menus and popovers using the motion tokens; none with reduced motion. | S |
| 143 | Modal motion: backdrop fade + scale 95 to 100 percent | missing | app/src/lib/ui/Modal.svelte has no transition | Backdrop fade and 95 to 100 percent scale in 250 ms, off with reduced motion. | S |
| 144 | Button colour fade 150 ms and menu hover 50 ms | partial | motion-fast utility (app/src/app.css:137, 120 ms) on some elements | Apply a 150 ms colour transition to every .btn and 50 ms to .menu-item. | S |
| 145 | Skeleton loading | done | IV:928; BP:468-471; LP:316-317 | | |
| 146 | Empty states | done | BP:477-488; BL:873-874; filters page:165; Bell.svelte; e2e states.spec.ts ST-1 to ST-7 | | |
| 147 | Not found page with error code | partial | space not found SL:218; item not found in ItemPanel.svelte | app/src/routes/+error.svelte with the status code and links to Spaces and the space's default tab. | S |
| 148 | Onboarding spotlight cards | missing | | Owner decided 2026-12-10: build (batch H). A short first-visit tour of cards pointing at Create, the board, the backlog, filters, the item panel and the ? shortcuts, with Next, Back and Skip; shown once per person, replay from the profile menu; keyboard and reduced-motion friendly. | S |
| 149 | Rovo AI | skip | | Atlassian AI (owner decision). | |
| 150 | Confluence / Slack / Teams / Marketplace | skip | | Atlassian integrations (owner decision). | |
| 151 | Atlassian brand / icons / illustrations / help text | skip | | Never copied (owner decision). | |
| 152 | Archive space (Premium) | skip | | Paid-tier feature (owner decision). | |
| 153 | Backlog view with one container per sprint plus Backlog | done | BL:745-888; e2e F06-H0 | | |
| 154 | Sprint header: name / dates / count / points / Start / menu | done | BL:768-822; e2e F06-H0, F05-H1 | | |
| 155 | Empty sprint drop zone with guidance | done | BL:873-874 | | |
| 156 | Backlog rows with type / key / summary / ... | done | app/src/lib/backlog/Row.svelte; ROW_FIELDS in app/src/lib/backlog/bulk.ts | | |
| 157 | Drag backlog rows into a sprint and reorder | done | e2e F04-H1, F04-H1b, F04-H2 | | |
| 158 | Backlog row menu | partial | BL:564-579 | Add Move up / down one, Copy key, Flag, Split and Delete. | S |
| 159 | Split Story from the backlog row menu | partial | Split only in the item view (app/src/lib/item/SplitDialog.svelte) | Split in the backlog row menu, opening the same dialog. | S |
| 160 | Multi-select rows with a bulk bar | done | BL; BB; e2e F12-H1, F12-H2, F12-E1 | | |
| 161 | Bulk edit panel: assignee / due / labels / parent / priority (keep / clear) | partial | BB:199-215 (status, type, priority, assign), labels and assignees side sheet | Bulk due date and parent, and a Clear choice for priority, due date and parent. | S |
| 162 | Bulk label operations | done | BB:109-128; e2e BW-5 | | |
| 163 | Bulk change status with optional notification | partial | BB:199 | "Send notifications" checkbox that skips our in-app, push and email notices for the batch. | S |
| 164 | Create sprint | done | BL:324; e2e F04-H1 | | |
| 165 | Edit sprint: name / duration / date-time / auto start and complete / goal | partial | app/src/lib/sprint/SprintDialog.svelte (name, 1 to 4 weeks or custom, dates, goal) | Start and end times, and "start and complete automatically" run by the hourly cron. | M |
| 166 | Delete sprint | done | BL:330-345; e2e settings-iv.spec.ts | | |
| 167 | Start sprint dialog | done | SprintDialog.svelte; e2e F05-H1, F05-E1, F05-E2 | | |
| 168 | Board shows only the active sprint with dates / days left / goal / Complete | done | BP:419-438, 66-67 | | |
| 169 | Complete sprint with counts and destination | done | app/src/lib/sprint/CompleteSprintDialog.svelte; e2e F07-H1, F07-H2 | | |
| 170 | Board empty state when no sprint is active | done | BP:477-482 | | |
| 171 | Remove from sprint on a card | partial | item Sprint field IV:838-843; backlog Move to backlog BL:578 | Remove from sprint in the board card menu. | S |
| 172 | Backlog insights: sprint commitment and work type breakdown | partial | BL:670-696 (progress, workload) | Commitment (points at start vs now, snapshot kept at start) and a work type breakdown. | S |
| 173 | Backlog view settings: panels / empty sprints / density / fields | partial | BL:646-657 (row fields, epic and version panels) | Show empty sprints toggle and compact / comfortable density. | S |
| 174 | Epic panel with progress / create / reorder | partial | BL:712-731 | Drag to reorder epics (rank). | S |
| 175 | Filter backlog by epic with visible count | done | BL:632-640, 715-725 | | |
| 176 | Inline create in each backlog container | done | BL:878-885; e2e F08-H5 | | |
| 177 | Story point estimate field | done | CARD:113; BP:99-101; Row.svelte inline estimate; BL:783-786 | | |
| 178 | Subtasks on the parent card with expand toggle and count | partial | CARD:95 n/m count | Expand toggle on the card that lists its sub-tasks (key, title, status). | S |
| 179 | Epic tag on cards with change / view / remove parent | partial | CARD:89 | Click the tag for a menu: open epic, change parent, remove parent. | S |
| 180 | Done tick next to points on done cards | missing | | Check icon next to the points badge when the status category is done. | S |
| 181 | Card cover: colours / gradients / Unsplash / upload / remove | partial | CardCover.svelte image only | Cover colour or gradient from our own palette, upload and remove (Unsplash left out: third party). | M |
| 182 | Flag with optional reason; amber card | done | IV:380-404, 1266-1273; CARD:78 | | |
| 183 | Rename a column in place | partial | SB:354 only | Double-click the column name on the board to rename it (admins, writes the board config). | S |
| 184 | Add a status column from the board | partial | SB Add column and New status only | "+" after the last board column (admins) that creates a status and its column. | S |
| 185 | Toast after an action with an optional link | done | IV:255; CD:190; app/src/lib/toast.svelte.ts | | |
| 186 | Subtasks table with progress and column picker | done | app/src/lib/item/ChildTable.svelte; e2e I4-1 | | |
| 187 | Epic page child items table with progress | done | ChildTable for any parent IV:1085-1097 | | |
| 188 | Sprint field in work item details | done | IV:838-843 | | |
| 189 | Log work dialog | missing | | Owner decided 2026-12-10: build (batch G). Log work dialog (time spent, date started, remaining, note), time tracking bar in Details, time columns in the list, a time report per person and sprint with CSV export, and an MCP tool. Each entry is a GitHub comment with a hidden marker; totals in Project NUMBER fields Original estimate, Time spent and Remaining (recounted from the comments when needed). | M |
| 190 | Clone with options | partial | IV:248-259 copyItem(ALL_PARTS) | Dialog with the new summary and checkboxes for attachments, children, links, comments and sprint. | S |
| 191 | Move a work item to another space (wizard) | partial | IV:406-428 (repos of the same space); bulk move to another space BB:307-340 | Single-item Move to another space: pick space and repo, map status and type. | S |
| 192 | Attachments: list or strip / download all / delete all / preview | partial | AttachmentList.svelte; app/src/lib/attachments/zip/DownloadAllButton.svelte; app/src/lib/media/MediaViewer.svelte | Delete all (writers, with confirm). | S |
| 193 | Archive a work item with restore | done | IV:288-305; ArchivedDialog.svelte; worker items-archive.test.ts | | |
| 194 | Delete confirmation by typing delete with Archive alternative | partial | IV:970-991 plain confirm | Require typing "delete" and offer "Archive instead". | S |
| 195 | Summary epic progress bars | missing | | Epic progress bars (done of total children) on the Summary tab. | S |
| 196 | Create space wizard | done | app/src/routes/spaces/new/+page.svelte (repos, name, key, template); worker spaces.test.ts | | |
| 197 | Column header actions on hover with tooltips | partial | BP:570 collapse button always visible | Header actions fade in on hover and focus (150 ms) with the ... menu from row 15 and tooltips. | S |
| 198 | Collapse or expand all swimlanes (- key) | partial | BP:455-457 button | "-" key toggles all lanes; list it in the shortcuts dialog. | S |

## 2. Data model

Tables and fields in the recon's schema.sql that boardapp does not model yet, and where each would live.

| schema.sql | what is missing | where it can live |
|---|---|---|
| spaces.features.standups | stand-ups toggle | Project README config (`features`) |
| space_views (is_default, name, kind archived / attachments) | default tab, tab names, extra tabs | Project README config (`tabs`) |
| work_types.icon | icon per work type | Project README config |
| fields.type (paragraph, checkbox, url, people, labels, formula, dependent_dropdown, timestamp), fields.config, field_options.parent_option_id | richer custom field types | GitHub Project TEXT field holds the value; the type hint, formula and option tree in the README config |
| field_layouts.required / hide_when_empty / section | layout rules | README config (`fieldLayouts`) |
| work_items.cover_attachment_id | chosen cover | hidden marker in the issue body (like web links) |
| work_items.time fields, worklogs | time tracking | ask; if wanted: D1 (per item rows) or comments with a marker |
| work_items.restricted_roles | per-item restriction | not at all (GitHub cannot hide an issue) |
| link_types duplicates (non-closing) | duplicates link kind | body markers (like clones / causes) |
| comments.parent_id | replies | body marker in the reply comment (GitHub has no threads) |
| change_log | history beyond status | GitHub issue timeline events (assigned, labeled, renamed, milestoned, closed); Project field changes (priority, points) are not in the issue timeline, so only writes made through the app could be logged, in D1 |
| boards.column_size / scroll_mode | view options | README config (board) |
| sprints.auto_start_complete, start_at / end_at times | automatic sprints | README config (sprint meta) plus the hourly cron |
| sprints.committed_points, sprint_items_snapshot | commitment snapshot | README config (small number per sprint) or D1 |
| list_views, format_rules | shared list view | README config |
| view_drafts | per-person unsaved view | localStorage (now) or D1 |
| saved_filters.description, saved_filter_shares (user, can_edit) | description, editors | D1 |
| stars (space, work_item, board) | starred spaces and items | D1 |
| recent_items action worked_on | Worked on | GitHub search (involves:@me) or D1 from our writes |
| pinned_fields | pins across devices | localStorage now; D1 if wanted |
| user_prefs.item_layout / create_view | layout choices | D1 (or localStorage) |
| resolutions (custom list) | custom resolutions | not at all (GitHub state_reason is fixed) |

## 3. Build batches

Every partial and missing row (101 rows) is in exactly one batch. Batches are grouped by component so separate worktrees rarely touch the same file.

### Batch A: Board (28 rows)
Rows 4, 5, 8, 9, 10, 12, 15, 17, 24, 26, 27, 29, 30, 31, 32, 33, 34, 40, 141, 171, 178, 179, 180, 181, 183, 184, 197, 198.
Files: BP, CARD, app/src/lib/board/CardCover.svelte, app/src/lib/board/ContextMenu.svelte, app/src/lib/board/swimlanes.ts, cards.ts, kanban.ts, a new app/src/lib/board/cardMenu.ts (move cardItems out of BP), SB (Cards and Columns sections), SD (Stand-ups toggle only), shared/src/config.ts (board view options, cover marker, stand-ups feature), worker config validation.
Tests: unit in app (swimlanes.test.ts for priority / type / label lanes, cardMenu actions, view-option reducers, between-card ranking), shared config schema tests for the new board fields; Playwright e2e/board-wave5.spec.ts against the mock: hover actions and inline title edit, card menu (copy key, flag, remove from sprint, archive), composer pickers and insert between cards, column header menu (limit, move, rename), add status column, lanes by priority, save / reset view, full screen and stand-up mode, "-" toggles lanes.

### Batch B: Item view (18 rows)
Rows 55, 59, 60, 66, 68, 70, 71, 75, 77, 89, 90, 92, 93, 94, 190, 191, 192, 194.
Files: IV, app/src/lib/item/ItemPanel.svelte, ChildTable.svelte, webLinks.ts and itemRels.ts (duplicates marker, reply marker), itemOps.ts (clone options), a new PersonPicker / ItemPicker in app/src/lib/ui, app/src/lib/attachments/AttachmentList.svelte, shared/src/domain.ts (timeline events), worker item detail route (timeline read), mock item detail.
Tests: worker unit tests for the timeline event mapping and the duplicates marker; app unit tests for reply quoting, clone options and history formatting; e2e/item-wave5.spec.ts: type change from the breadcrumb, choose existing sub-task, duplicates link, create linked item, history shows assignee and label changes, sort oldest first, reply and starter chips, clone dialog, move to another space, delete all attachments, typed delete confirm with Archive instead, panel resize.

### Batch C: Editor and create dialog (8 rows)
Rows 83, 84, 85, 86, 96, 98, 99, 100.
Files: ME, a new app/src/lib/item/editorCommands.ts (pure Markdown transforms), CD, app/src/lib/ui.svelte.ts (create view mode).
Tests: app unit tests for every editor command (bold, heading, list, table, quote, details, link) on selections; e2e/editor-create.spec.ts: toolbar and shortcuts change the textarea, insert menu adds a table, create dialog space picker shows recent spaces, compact and floating modes, linked item set on create, hidden fields remembered. Note: row 138 (required fields) in batch F also touches the create dialog check; F only adds a validation call, merge C first.

### Batch D: List, backlog, sprints and bulk (19 rows)
Rows 101, 104, 105, 106, 107, 111, 112, 115, 116, 118, 119, 158, 159, 161, 163, 165, 172, 173, 174.
Files: LP, app/src/lib/list/columns.ts and view.ts, a new app/src/lib/list/formatRules.ts, BL, app/src/lib/backlog/Row.svelte, bulk.ts, BB, app/src/lib/sprint/SprintDialog.svelte, shared/src/config.ts (list view, sprint auto flags and commitment), worker/src/cron.ts (auto start and complete), worker batch route (notify flag).
Tests: app unit tests for new columns, date-bucket grouping, format rule evaluation, paging; shared tests for the list view config; worker tests for the cron sprint auto start / complete and the batch notify flag; e2e/list-wave5.spec.ts (header menu, resize, row menu, inline edit of summary and dates, save / reset list, format rule, chart, CSV export, load more) and e2e/backlog-wave5.spec.ts (row menu extras, split, bulk due / parent / clear, notify checkbox, auto sprint fields, commitment, empty sprints and density, epic reorder).

### Batch E: Navigation, search, filters and motion (18 rows)
Rows 18, 20, 22, 48, 49, 50, 51, 121, 122, 126, 127, 129, 130, 131, 142, 143, 144, 147.
Files: app/src/lib/shell/TopBar.svelte, a new search dropdown and Recent / Starred menus in app/src/lib/shell, FB, FP, app/src/lib/filters/fields.ts, SaveFilterDialog.svelte, SR, app/src/routes/filters, for-you page, SL (space menu, share dialog, tabs), SD Tabs section, app/src/lib/settings/tabs.ts, app/src/lib/ui/Menu.svelte and Modal.svelte, app.css, a new app/src/routes/+error.svelte, worker D1 migration for stars and filter description / editors.
Tests: app unit tests for value counts, advanced operators, default filter queries, recent grouping by day, tab defaults; worker tests for stars and filter editors; e2e/nav-wave5.spec.ts: search dropdown recent and live results, Recent and Starred menus, star a space and an item, default filters, filter description, For you Worked on tab, space share dialog, default tab, Archived and Attachments tabs, 404 page; a reduced-motion check that menus and modals open without animation.

### Batch F: Settings, workflow diagram and Summary (10 rows)
Rows 42, 46, 133, 134, 135, 136, 137, 138, 139, 195.
Files: SW plus a new app/src/lib/settings/WorkflowDiagram.svelte, SF, app/src/lib/item/FieldLayoutSection.svelte and fieldLayout.ts, CustomFieldsPanel.svelte, app/src/lib/ui/TypeIcon.svelte, a new app/src/routes/s/[key]/summary route reusing app/src/lib/reports charts, shared/src/config.ts (field type hints, layout rules, type icons), worker custom field routes.
Tests: shared unit tests for field type parsing (checkbox, URL, people, formula, dependent options) and required-field checks; app unit tests for the diagram layout and summary aggregates; worker tests for custom field writes with type hints; e2e/settings-wave5.spec.ts (diagram shows nodes and arrows, zoom and keyboard move, type icon pick, required field blocks create, new field types edit in the item) and e2e/summary.spec.ts (tiles, donut, activity, breakdowns, epic progress).

### Batch G: Work log and time tracking (2 rows, owner decision 2026-12-10)
Rows 91, 189. Built after batch B merges (both change the item view's Activity and Details).
Files: a new app/src/lib/item/WorkLog.svelte and LogWorkDialog.svelte, IV (Activity tab and Details time bar), shared/src/worklog.ts (marker format, duration parsing like 2h 30m, totals), worker routes for logging (comment plus Project number fields, created on first use), list columns, a time report in app/src/lib/reports with CSV export, an MCP tool.
Tests: shared unit tests for duration parsing, markers and recounting; worker tests for log, edit, delete and field creation; e2e/worklog.spec.ts.

### Batch H: Bulk merge and onboarding cards (2 rows, owner decision 2026-12-10)
Rows 110, 148. Built after batches D (bulk bar) and E (top bar and shell) merge.
Files: app/src/lib/backlog/BulkBar.svelte and a new MergeDialog.svelte, a merge op in the worker batch route (or its own route) with tests, an MCP tool with confirm; a new app/src/lib/shell/Tour.svelte with its steps, started once per person (localStorage) and from the profile menu.
Tests: worker tests for merge (fields carried over, others closed as duplicates, subrequest budget); e2e/merge-tour.spec.ts.

## 4. Ask the owner

All questions answered on 2026-12-10 (rows 54, 91, 110, 148, 189 build; row 140 skip).
