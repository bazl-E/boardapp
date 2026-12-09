# Feature inventory: Jira Cloud boards, backlog, sprints, work items, search, notifications, space settings

Built on 2026-12-09 from Atlassian's public help pages and public REST reference only (fetched with curl, no login, no Jira account). Feature names are short labels in our own words. Out of scope by the user's decision: timeline, reports and dashboards, forms, goals, worklog and time tracking, calendar, plans (Premium), service management, AI and agents.

Sources read:
- Help navigation (the full Jira Software Cloud docs tree, as served on every help page): https://support.atlassian.com/jira-software-cloud/docs/use-keyboard-shortcuts/
- Scrum backlog: https://support.atlassian.com/jira-software-cloud/docs/use-your-scrum-backlog/
- Active sprints: https://support.atlassian.com/jira-software-cloud/docs/use-active-sprints/
- Customize cards: https://support.atlassian.com/jira-software-cloud/docs/customize-cards/
- List view filter / sort / rank: https://support.atlassian.com/jira-software-cloud/docs/filter-sort-copy-and-rank-work-items-in-the-list/
- Manage filters: https://support.atlassian.com/jira-software-cloud/docs/manage-filters/
- JQL fields / operators / functions / keywords: https://support.atlassian.com/jira-software-cloud/docs/jql-fields/ , .../jql-operators/ , .../jql-functions/ , .../jql-keywords/
- REST v3 resource groups: https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/

Legend at the end of each line: [have] built, [part] partly built, [miss] not built, [skip] GitHub cannot support it or it is out of scope. "csv" means the feature already has a row in features.csv; "new" means a row was appended today.

## 1. Spaces and boards
Source: help navigation, sections "Manage Jira Cloud spaces" and "Configure a company-managed board".
- Create a space from a template (Scrum / Kanban) [have] csv
- Edit space details (name, key, avatar, description) [part] new
- Delete or archive a space [miss] new
- Switch between spaces and boards [have] csv
- Create a Scrum board [have] csv
- Create a Kanban board [part] csv
- Create a board from a saved filter [miss] csv
- Copy an existing board [miss] new
- Edit the board query (which items a board shows) [miss] new
- Kanban sub-filter: hide done items after N days [miss] new
- Configure columns (add / rename / delete / reorder) [have] csv
- Map statuses to columns, unmapped panel [have] csv
- Column min / max limits (WIP) [have] csv
- Simplified workflow (board owns the statuses) [have] csv (Create custom statuses)
- Configure custom (quick) filters [have] csv
- Configure swimlanes: assignee / epic / query [have] csv
- Swimlanes by stories (subtasks under their parent) [miss] new
- Collapse and expand swimlanes and columns [part] new
- Card colors by type / priority / assignee / query [miss] csv
- Card fields: up to 3 extra fields [miss] csv
- Card covers (image on the card) [miss] new
- Days in column dots [miss] csv
- Estimation statistic: story points / item count / none [part] new
- Working days for sprints [skip] new (only feeds reports)
- Change board location [skip] (Jira-only concept, no row)
- Enable ranking [have] (always on, no row)
- Customize the space navigation (hide tabs) [miss] new
- Toggle agile features per space (backlog / sprints / estimation / releases) [part] new

## 2. Board (active sprint / Kanban board)
Source: "Use active sprints", "Customize cards", "Show or hide work items on your board with custom filters".
- Drag between columns to transition [have] csv
- Drop zones per status inside a column [have] csv
- Rank inside a column [have] csv
- Subtasks shown indented with the parent key [have] new (Card shows parent key)
- Sprint header with goal and days remaining [have] new
- Complete sprint from the board [have] csv (Complete sprint)
- Quick filters, assignee avatars, text search [have] csv
- Flagged highlight [have] csv
- Create work item inline in a column [miss] new
- Card context menu (right-click / More actions on a card) [part] new

## 3. Backlog
Source: "Use your scrum backlog", "Use your kanban backlog", "Manage epics in a scrum space", "Configure versions in a scrum space".
- Ranked backlog list [have] csv
- Create sprint, drag in and out [have] csv
- Inline create at the bottom of a sprint or the backlog [have] csv
- New item lands under the selected item [miss] new
- Send to top / bottom of backlog (row menu) [part] csv
- Multi-select with checkboxes, Ctrl and Shift [have] csv
- Inline edit on rows: summary / assignee / estimate / parent / priority [part] csv (estimate) + new (others)
- Bulk edit fields from the backlog with Add / Find and remove / Replace all / Remove all and a review step [part] new
- Bulk status change grouped by workflow [miss] csv (Bulk edit)
- Split a work item [miss] new
- Flag with a comment [part] csv
- Delete from the backlog (single and bulk) [part] new (bulk delete)
- Sprint workload per assignee (avatars on the sprint header) [miss] new
- Collapse sprint sections [have] new
- Drag the divider to move several items into a sprint [miss] new
- Epic panel: create epic, drag onto epic, filter [part] csv
- Version panel: create, drag onto version, filter [part] csv
- J / K moves through the backlog with details on the right; E edits the estimate [part] new
- Kanban backlog [miss] csv

## 4. Sprints
Source: help navigation, section "Coordinate and monitor work with sprints".
- Create, start (name / dates / goal / duration), complete [have] csv
- Edit or delete a future sprint [part] csv
- Parallel sprints [part] csv (One active sprint at a time)
- Move or transition items in an active sprint [have] csv
- Add items to an active sprint (scope change warning) [part] new
- Remove items from an active sprint [have] csv (drag out)
- Reorder future sprints [miss] new
- Reopen a completed sprint [miss] new
- Delete a completed sprint [miss] new
- Sprint report / burndown [skip] csv (reports out)

## 5. Work items
Source: help navigation, sections "Create and configure your work items", "Work on and progress your work items"; REST v3 groups Issues, Issue links, Issue votes, Issue watchers, Issue comments, Issue attachments, Issue remote links, Issue resolutions.
- Quick create and full create, create another [have] csv
- Create a subtask / child [have] csv
- Side panel and full page view [have] csv
- Edit summary / description (Markdown) [have] csv
- Transition (status menu) [have] csv
- Assign, assign to me [have] csv
- Edit parent [have] new
- Priority, labels, estimate, due date, components, fix version [have or part] csv
- Affects version [miss] csv
- Environment field [miss] new
- Start date field [miss] new
- Custom fields (text / number / date / single select) [miss] new
- Created / updated / resolved dates shown [part] new
- Pin a field to the top of the view [miss] new
- Configure field layout per work type [miss] new
- Find a field in the item view [miss] new
- Child item table with progress and chosen columns [part] new
- Strikethrough for done children and links [miss] new
- Flag with comment [part] csv
- Rank from the item view (top / bottom) [miss] new
- Link: blocks / duplicates / relates / clones / causes; unlink [part] csv
- Web links (link a URL to an item) [miss] new
- Clone [miss] csv
- Split [miss] new (see backlog)
- Move to another space [part] csv
- Archive a work item [miss] new
- Delete [part] csv
- Watch, watcher list, votes [part] csv
- Share an item with a person (notify them) [part] new
- Copy link and key [part] csv
- Attachments: add / delete / paste / lightbox [have] (csv row "Attachments" is stale: says no, code has it)
- Attachments: download all, strip vs list view, insert existing into description [miss] new
- Comments add / edit / delete, mentions, reactions, link to a comment [part] csv
- Activity tabs: all / comments / history [have] csv
- Smart links (URL unfurl into a titled chip) [miss] new
- Presence: see who else is viewing or editing [miss] new
- Auto-assign: component lead as default assignee [miss] new
- Resolution [have] csv; customize the resolution list [skip] new
- Security level, classification, redaction, custom emojis [skip] new

## 6. Search, JQL and filters
Source: JQL fields / operators / functions / keywords pages; "Search for work items in Jira"; "Manage filters"; "Work with search results".
- Basic search with field pickers [part] csv
- JQL with autocomplete and inline errors [have] csv
- JQL operators = != > >= < <= IN, NOT IN, ~, !~, IS, IS NOT [have]
- JQL WAS / WAS IN / WAS NOT / CHANGED with FROM / TO / BY / DURING / BEFORE / AFTER [part] new
- JQL keywords AND OR NOT EMPTY NULL ORDER BY [have]
- JQL functions present: currentUser, membersOf, openSprints, futureSprints, closedSprints, now, startOfDay, endOfDay, startOfWeek, endOfWeek [have]
- JQL functions: startOfMonth / endOfMonth / startOfYear / endOfYear [miss] new
- JQL functions: releasedVersions / unreleasedVersions / latestReleasedVersion / earliestUnreleasedVersion [miss] new
- JQL functions: watchedWorkItems / votedWorkItems / workItemHistory / updatedBy / linkedWorkItems / parentEpic [miss] new
- JQL functions: standardWorkTypes / subtaskWorkTypes / componentsLeadByUser [miss] new
- JQL fields present: type, status, statusCategory, assignee, reporter, priority, labels, component, sprint, fixVersion, parent, text, summary, created, updated, due, resolution, flagged, watcher, key, rank
- JQL fields missing: description, comment, creator, resolved, space (project), issueLink / linkType, hierarchyLevel, votes, voter, lastViewed, environment, affectedVersion [miss] new
- Recent work items (recently viewed) [miss] new
- "For you" page: assigned to me, recently viewed, starred [miss] new
- Search results: list / detail view switch [part] new
- Export search results to CSV [miss] new
- Bulk edit from search results [part] new
- Saved filters, star a filter [have] csv
- Copy a filter [miss] new
- Share a filter (space / group / public) [miss] csv
- Filter email subscription [miss] csv; RSS feed [skip] new
- Manage other users' shared filters (admin) [skip] new

## 7. List view
Source: "Manage and update work in a list", "Filter, sort, copy, and rank work items in the list".
- Table with inline edit, column chooser, sort by column [have] csv
- Reorder columns by drag [miss] new
- Hide done items toggle [miss] new
- Manual rank by dragging rows [miss] new
- Group (categorize) rows by a field [miss] new
- Expand children under parents (hierarchy rows) [miss] new
- Inline create a row [miss] new
- Copy selected rows to the clipboard [miss] new
- Delete from the list [part] (covered by Delete a work item)

## 8. Bulk changes
Source: help navigation, section "Update multiple work items at once"; REST v3 "Issue bulk operations".
- Edit fields in bulk [part] csv
- Change status in bulk [miss] csv
- Move in bulk to another space [miss] new
- Change work type in bulk [miss] new
- Delete in bulk [miss] new
- Watch in bulk [miss] new

## 9. Keyboard and navigation
Source: "Use keyboard shortcuts", section "Navigate Jira with your keyboard".
- ? dialog, c create, / search, j k, i, a, m, . [have] csv
- o open selected item [miss] new
- e edit estimate, n / p next and previous column [miss] new
- Edit fields of the selected item by keyboard: status, parent, assignee, estimate, sprint, due, labels, components, fix versions, priority, link [part] new ('.' opens the actions menu)
- Command palette [miss] new
- Turn keyboard shortcuts off [miss] new
- Markdown shortcuts in the editor [have] csv (Markdown editing)

## 10. Notifications
Source: "Customize notifications in team-managed spaces"; REST v3 "Issue notification schemes".
- In-app inbox, mark all read, per-user settings, browser push [have] csv
- Inbox filters: direct / watching, unread only [miss] new
- Email notifications [miss] new
- Per-space notification rules (event to recipients) [miss] new
- Slack / Teams notifications [skip] csv (partner integrations)

## 11. Workflows and space settings
Source: help navigation, "Manage how work flows in your team-managed space", "Set up work types in team-managed spaces", "Customize work item fields in team-managed spaces".
- Statuses create / edit / delete with item moves [have] csv
- Transitions and global transitions [miss] csv
- Workflow rules: restrict who can move, require a field, assign on move [miss] new
- Separate workflow per work type [miss] csv
- Manage work types (add with icon) [miss] csv
- Restrict access to a work type [skip] new
- Priorities and labels management screens [part] csv
- Add people to the space [skip] new (manage on GitHub repo access)
- Custom space templates [miss] new

## 12. Development integration
Source: help navigation, "Integrate your work items and development tools", "Work with development in Jira Cloud".
- Development panel (branches / PRs / commits) [miss] csv
- Linked PR moves status [miss] csv
- Create a branch from a work item [miss] new
- Smart commits (KEY-123 #done in commit messages) [miss] new
- Deployments on the item [miss] new
- Security vulnerabilities [skip] new

## Sorted implementation list (everything missing or partial)

Status at commit 53edf52 (2026-12-09, 17:20 IST), from the code and tests: **[done]** built and tested, **[partial]** with what is left, **[open]** not built.

Files key: BOARD = `app/src/routes/s/[key]/board/+page.svelte`, `app/src/lib/board/*`; BACKLOG = `app/src/routes/s/[key]/backlog/+page.svelte`, `app/src/lib/backlog/*`; LIST = `app/src/routes/s/[key]/list/+page.svelte`, `app/src/lib/list/*`; FILTERS = `app/src/lib/filters/*`, `app/src/routes/filters`, `app/src/routes/search`, `shared/src/filters.ts`; QUERY = `shared/src/query/*`; ITEM = `app/src/lib/item/*`; SHELL = `app/src/lib/shell/*`; BSET = `app/src/routes/s/[key]/settings/board`; SSET = new `app/src/routes/s/[key]/settings/*` pages; NOTIF = `app/src/lib/notifications/*`, `app/src/routes/settings/notifications`; W-ITEMS = `worker/src/handlers/items.ts`; W-EXTRAS = `worker/src/handlers/extras.ts`; W-SPACES = `worker/src/handlers/spaces.ts`; W-SPRINTS = `worker/src/handlers/sprints.ts`; W-USER = `worker/src/handlers/user.ts`; API = `shared/src/api.ts`; CFG = `shared/src/config.ts`.

Suggested worker split with no file overlap: (A) BOARD + BSET + CFG, (B) BACKLOG + W-SPRINTS, (C) ITEM + W-ITEMS + W-EXTRAS, (D) FILTERS + QUERY + LIST, (E) SHELL + NOTIF + W-USER, (F) SSET + W-SPACES. Rows touching API need a short lock (one worker at a time).

### must
1. Basic search field pickers on the search page: reuse FilterBar pickers to build a query; FILTERS (`app/src/routes/search`). **[done]**
2. Copy link and key: add Copy key next to Copy link; ITEM (`ShareMenu.svelte`, `ItemView.svelte`). **[done]**
3. Priority list customization screen: settings page calling existing PUT /priorities; SSET. **[done]**
4. Multi-select send to top / bottom and drag several rows: row menu calling POST /batch rank ops; BACKLOG. **[done]**
5. Create a Kanban board tests: Worker test plus e2e for template kanban; tests only (worker/test, e2e). **[done]**
6. Edit or delete a future sprint tests: e2e and Worker tests for PATCH / DELETE sprints; tests only. **[done]**

### should
7. Bulk change status and labels: add op status to BatchOp (field write already exists) and a Status / Labels menu in BulkBar; BACKLOG + API + W-ITEMS (batch handler). **[done]**
8. Inline edit summary / assignee / priority / parent / estimate on backlog rows: reuse List view cell editors; BACKLOG (`Row.svelte`). **[done]**
9. Bulk edit modes Add / Find and remove / Replace all / Remove all with a review step: side sheet over BulkBar building labels / assignees batch ops; BACKLOG + LIST. **[done]**
10. Workflow transitions (allowed moves): transitions map in board config, enforced in status menu and drop zones; CFG + BSET + BOARD + ITEM (status menu only). **[done]**
11. Due date tests and filter: tests only plus due filter check; FILTERS. **[done]**
12. Components and fix version editable in the item view: Details panel pickers; ITEM. **[done]**
13. Flag with a comment: optional comment box posting a comment; ITEM. **[done]**
14. Epic panel in the backlog: left panel listing epics with create, drop-to-set-parent, click-to-filter; BACKLOG. **[done]**
15. Kanban backlog: per-board toggle; first column statuses go to a backlog page; CFG + BSET + BACKLOG. **[done]**
16. Kanban sub-filter (hide done older than N days): closedAt check in board apply; CFG + BSET + BOARD. **[done]**
17. Estimation statistic item count: add 'count' to estimation enum, show counts in sprint headers and columns; CFG + BSET + BACKLOG + BOARD. **[done]**
18. Swimlanes by stories: lane per parent with its subtasks; BOARD (`swimlanes.ts`). **[done]**
19. Sprint workload per assignee: avatars with point totals in sprint header; BACKLOG. **[done]**
20. Delete in bulk: BulkBar Delete calling DELETE /items/:iid (admins) or close as not planned; BACKLOG + LIST. **[done]**
21. Custom fields (text / number / date / single select): GitHub Project custom fields; read in items scan, edit in Details panel, create in settings; W-SPACES + W-ITEMS + ITEM + SSET + API. **[done]**
22. Edit space details (name / avatar / description; key change rewrites prefix only): SSET + W-SPACES. **[done]**
23. Delete or archive a space: remove our space config, leave the GitHub Project; SSET + W-SPACES. **[done]**
24. Toggle agile features per space (backlog / sprints / estimation / releases): config flags hiding nav tabs; CFG + SSET + `app/src/routes/s/[key]/+layout.svelte`. **[done]**
25. Child item table with progress and columns: progress bar from subIssues summary, status / assignee columns; ITEM. **[partial]** columns of the child table not chosen.
26. Created / updated / resolved dates in Details: closedAt for resolved; ITEM. **[done]**
27. Recent work items: keep last 20 viewed ids per user in the Worker (or localStorage); list in search popup and top bar; SHELL + W-USER. **[done]**
28. "For you" page: assigned to me, recently viewed, starred filters, across spaces via GET /search; new route `app/src/routes/+page.svelte` (home) + W-USER. **[done]**
29. Export search results to CSV: build CSV in the browser from the result rows; FILTERS (`app/src/routes/search`) + LIST. **[done]**
30. Bulk edit from search results: reuse BulkBar on the search page; FILTERS. **[done]**
31. JQL month / year date functions: add startOfMonth / endOfMonth / startOfYear / endOfYear to FUNCTIONS and resolveDate; QUERY. **[done]**
32. Keyboard o / e / n / p: open selected, edit estimate, next and previous column; SHELL (`ShortcutsDialog.svelte`) + `app/src/lib/item/jk.ts` + BOARD. **[done]**
33. Inbox filters (direct / watching, unread only): tab and toggle on the notification list; NOTIF. **[done]**
34. Hide done items toggle in the list: LIST. **[done]**
35. Development panel: closingIssuesReferences, linked branches and commits from the GitHub timeline; ITEM + W-ITEMS. **[done]**
36. Linked PR moves status: webhook on pull_request opened / merged maps to In Review / Done; `worker/src/index.ts` webhook + W-SPACES config. **[done]**
37. Create a branch from a work item: GitHub createLinkedBranch named KEY-123-summary; ITEM + W-ITEMS. **[done]**
38. Smart commits: push webhook parses KEY-123 #comment / #done; `worker/src/notify-hooks.ts` area. **[done]**
39. Manage labels page (rename / recolour / delete): uses PUT /spaces/:sid/labels; SSET. **[done]**
40. Recently updated quick filter test: e2e for the default Recently updated filter; tests only. **[done]**
41. Create work item inline in a board column: small inline form at the bottom of the first column; BOARD. **[done]**
42. Card context menu (right-click): reuse item actions menu; BOARD + BACKLOG. **[done]**
43. Keyboard w to watch the open item (closes the csv shortcuts row with 32): SHELL + ITEM. **[done]**

### could
44. Card layout extra fields and card colors: BSET Cards section + Card.svelte; BSET + BOARD. **[done]**
45. Days in column: status-change time from the timeline ProjectV2ItemStatusChangedEvent; W-ITEMS + BOARD. **[open]** not built.
46. Card covers: first image attachment as a cover; BOARD + `app/src/lib/attachments`. **[open]** not built.
47. Collapse swimlanes and columns, collapse all: BOARD. **[done]**
48. Board created from a saved filter and editable board query: board config query evaluated with QUERY; BSET + BOARD. **[partial]** board query done; creating a board from a saved filter not.
49. Copy an existing board: duplicate board config into another space; BSET + W-SPACES. **[done]**
50. Global transitions, transition screens, workflow per type, workflow rules: CFG + BSET + ITEM. **[partial]** global and per-type workflows done; transition screens and workflow rules open.
51. Manage work types: GitHub org issue types (create needs org admin); SSET + W-SPACES. **[partial]** custom label types with a level; no icons or native issue type creation.
52. Version panel in the backlog: BACKLOG. **[done]**
53. Split a work item: create a copy (type / labels / priority / parent), relate them, choose target sprint; BACKLOG + W-ITEMS. **[done]**
54. Drag the divider to move several items into a sprint: BACKLOG. **[done]**
55. New item lands under the selected backlog item: rank after selection; BACKLOG. **[done]**
56. Reorder future sprints, reopen a completed sprint, delete a completed sprint: sprint order and state in board config; GitHub iterations stay; W-SPRINTS + BACKLOG. **[done]**
57. Scope change warning when adding to an active sprint: BACKLOG. **[done]**
58. Parallel sprints: allow several active sprints, board picks one; W-SPRINTS + BOARD. **[done]**
59. Clone a work item: new issue with same body, labels, fields, link as relates; ITEM + W-ITEMS. **[done]**
60. Convert subtask to item and back: remove or add sub-issue parent; ITEM. **[done]**
61. Archive a work item: GitHub archiveProjectV2Item (hidden from board, kept in repo); ITEM + W-ITEMS. **[done]**
62. Move to another space UI: existing transfer route; ITEM. **[done]**
63. Link relates / clones / causes UI: relates is native; clones / causes as a marker line in the body; ITEM + W-ITEMS. **[partial]** relates to done; no causes link type.
64. Web links: Markdown list section in the body or a comment; ITEM. **[done]**
65. Watcher list, votes (+1 reaction count): ITEM + W-ITEMS. **[done]**
66. Reactions UI on comments and link to a single comment: ITEM. **[partial]** reactions done; link to a single comment open.
67. Share an item with a person: mention comment or Web Push to a chosen user; ITEM + W-USER. **[done]**
68. Attachments extras: download all as zip in the browser, strip / list switch, insert existing into description; `app/src/lib/attachments`. **[done]**
69. Pin a field, find a field, field layout per type: ITEM + CFG. **[open]** not built.
70. Strikethrough done children and links: ITEM. **[done]**
71. Rank from the item view (top / bottom): ITEM. **[done]**
72. Environment, start date, affects version: GitHub Project text / date fields or labels; W-ITEMS + ITEM. **[done]**
73. Smart links: unfurl GitHub and our own item URLs into chips; ITEM (`MarkdownEditor.svelte`, `sanitize.ts`). **[done]**
74. Presence (who is viewing): through the existing space WebSocket (`worker/src/space-room.ts`); ITEM. **[done]**
75. Auto-assign to component lead: create handler picks lead when assignee empty; W-ITEMS. **[done]**
76. JQL WAS / CHANGED predicates, more functions and fields (version, watched, history, linked, parentEpic, work-type functions, description, comment, creator, resolved, space, link type, votes, lastViewed): QUERY + W-EXTRAS search translation. **[partial]** WAS / CHANGED and most fields done; version and work-type functions, space / link type / hierarchy / lastViewed open.
77. Search results list / detail view switch: FILTERS. **[done]**
78. Copy a filter, shared filters, filter email subscriptions: W-USER + FILTERS. **[partial]** copy and shared filters done; email subscriptions open.
79. List view: drag to reorder columns, manual rank, group by field, child rows, inline create, copy rows: LIST. **[partial]** all but manual rank by dragging rows.
80. Bulk move, bulk change type, bulk watch: BatchOp additions; API + W-ITEMS + BACKLOG. **[partial]** change type and watch done; bulk move to another space open.
81. Command palette and turn shortcuts off: SHELL. **[done]**
82. Keyboard field edits for the selected item: SHELL + ITEM. **[partial]** s / l / p / w keys; no direct parent / sprint / due / link keys.
83. Email notifications and per-space notification rules: needs an email provider; W-USER + `worker/src/notify.ts` + NOTIF. **[open]** not built (no email provider; per-user prefs only).
84. Customize the space navigation and custom space templates: SSET + `app/src/routes/s/[key]/+layout.svelte`. **[partial]** space navigation done; custom space templates open.
85. Deployments on the item: GitHub deployments API; ITEM + W-ITEMS. **[done]**
86. Dark mode switch: SHELL (`TopBar.svelte`). **[done]**
87. Delete a work item test, Due date test, Components tests: tests only. **[done]**
88. Import from a Jira CSV export: new import page + `worker/src/import.ts`. **[done]**

### GitHub cannot support (skip)
- Comment visibility by group or role; security levels, classification, redaction: GitHub has no per-comment or per-issue visibility inside a repo.
- Restrict access to a work type; permission and notification schemes; adding people to space roles: access comes from GitHub repo roles.
- Customize the resolution list: GitHub state_reason is a fixed set (completed / not planned / duplicate).
- Custom emojis: GitHub reactions are a fixed set.
- Filter RSS feeds and admin management of other users' filters: no value without org-level admin features.
- Working days: only feeds reports, which are out of scope.
- Security vulnerabilities panel, approvals, Slack / Teams / Confluence: partner features or out of scope.
