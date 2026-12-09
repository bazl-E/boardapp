# Status

2026-12-09, at commit 55dbcab (the UX worker's uncommitted `ItemView.svelte` edits are not counted).
`clone` in `replica/features.csv` was filled from the code and tests: `yes` means built and covered by a unit or
e2e test, or confirmed on real GitHub in the main session's smoke run (all 18 steps passed). `partial` notes say
what is missing. Unit tests at this commit: worker 146 passed (14 files).

## Summary

Parity **79.5 / 100**. 102 features counted (12 skipped on purpose).

| priority | done (original features) | new for this app |
| --- | --- | --- |
| must | 38 of 44 (6 partial) | 3 of 3 |
| should | 18 of 32 (11 partial, 3 no) | 1 of 2 (linked PR status not built) |
| could | 4 of 26 (5 partial, 17 no) | 0 of 1 (Jira CSV import not built) |

### Must-haves not fully done (build order)

1. Multi-select in the backlog: send to top / bottom is missing (and dragging several selected rows).
2. Create a Kanban board: built, but no test and not in the real-GitHub smoke run.
3. Basic search with field pickers: words search only; no field pickers on the search page.
4. Edit or delete a future sprint: built (sprint menu), but no test and not in the smoke run.
5. Copy link and key: Copy link only; no copy key; neither tested.
6. Priority list customization: setting a priority works; no screen to edit the list (Worker route only).

### Partial (should and could)

- Should: edit estimates inline in the backlog (List view only); epic panel in the backlog (Filter menu only);
  bulk edit (no bulk status or labels); keyboard shortcuts (no next / previous / watch); fix version and components
  (not editable in the item view at HEAD; the UX worker is adding them); manage labels (no page); manage the priority
  list (no screen); delete a work item (no test); due date (no test); flag with an optional comment (no comment).
- Could: version panel in the backlog; reactions (Worker route only); relates to / clones / causes (Worker relates
  route only, no UI); dark mode (tokens, no switch or test); move an item to another space (Worker route only).

## parity.py output

```
Parity: 79.5 / 100

features 79.5  (102 counted, must-haves 38 of 44 done)

Not shippable yet: 6 must-have features are not done.

By area, weakest first
- integrations                   0.0  (1 features)
- settings                      40.0  (3 features)
- releases                      50.0  (3 features)
- navigation                    50.0  (1 features)
- bulk                          50.0  (1 features)
- search                        61.1  (5 features)
- workflow                      64.3  (7 features)
- backlog                       71.4  (9 features)
- boards                        72.2  (4 features)
- work items                    80.2  (28 features)
- comments                      81.2  (4 features)
- sprints                       89.3  (5 features)
- board                         91.4  (16 features)
- links                         91.7  (3 features)
- ux                            91.7  (3 features)
- spaces                       100.0  (2 features)
- board settings               100.0  (2 features)
- list                         100.0  (1 features)
- components                   100.0  (1 features)
- notifications                100.0  (2 features)
- realtime                     100.0  (1 features)

Missing, in build order
- [must] backlog: Multi-select in the backlog; send to sprint / top / bottom, partial  (cmd/shift-click and Move to sprint work (e2e F12-H1 and F12-H2); missing: send to top / bottom of the backlog; dragging several selected rows)
- [must] boards: Create a Kanban board, partial  (built (template kanban in create space; board shows all items); missing: no e2e or Worker test of a Kanban space and not in the real-GitHub smoke run)
- [must] search: Basic search with field pickers, partial  (Words search works (search page; real-GitHub search); missing: field pickers on the search page (the board Filter menu covers loaded items only))
- [must] sprints: Edit or delete a future sprint, partial  (built (sprint menu Edit and Delete; PATCH and DELETE /sprints); missing: no unit or e2e test and not in the real-GitHub smoke run)
- [must] work items: Copy link and key, partial  (Copy link button in the item view; missing: no copy key action and no test of either)
- [must] work items: Priority (Highest / High / Medium / Low / Lowest; customizable), partial  (setting priority works (e2e F06-H8 and LV-H1); missing: no screen to customize the priority list (only PUT /priorities in the Worker))
- [should] backlog: Kanban backlog (optional per board), no
- [should] integrations: Development panel (linked branches / PRs / commits), no  (native GitHub data)
- [should] workflow: Workflow transitions (allowed moves between statuses), no  (not enforced in the status menu or drop zones (build-log))
- [should] backlog: Edit estimates inline in the backlog, partial  (inline points edit exists in the List view (e2e LV-H1); missing: backlog rows show points read-only)
- [should] backlog: Epic panel in the backlog (filter by epic), partial  (filter by epic works through the Filter menu (e2e F11-H5); missing: the epic side panel)
- [should] bulk: Bulk edit (status / assignee / labels / sprint / priority), partial  (throttled; sprint / priority / assignee through /batch (e2e F12-H1 and F12-H2; batch.test.ts); missing: bulk status and labels)
- [should] navigation: Keyboard shortcuts (create / next / previous / watch / search), partial  (c (e2e F08-H2) / search and ? help built; missing: next / previous / watch shortcuts)
- [should] releases: Fix version, partial  (GitHub milestone (one per issue); set in the create form; missing: not editable in the item view at HEAD (UX worker is adding it))
- [should] settings: Manage labels, partial  (labels are created from the label picker (e2e F08-H3); missing: no page to rename / recolour / delete labels)
- [should] settings: Manage the priority list, partial  (Worker PUT /priorities with REV-08 test; missing: no settings screen)
- [should] work items: Components, partial  (labels with a component: prefix; lead kept in config; set in the create form and the Components page (releases.test.ts); missing: not editable in the item view at HEAD (UX worker is adding it))
- [should] work items: Delete a work item, partial  (GitHub lets only admins delete; others close as not planned; built (item Details Delete); missing: no test)
- [should] work items: Due date, partial  (built (create form and item Details; card shows overdue); missing: no test sets or filters a due date)
- [should] work items: Flag / unflag with an optional comment, partial  (label flagged; flag and unflag tested (e2e F10-H2); missing: the optional comment)
- [could] board: Card colors by type / priority / assignee / query, no
- [could] board: Card layout: choose up to 3 extra fields, no
- [could] board: Days-in-column indicator, no  (needs status-change times from the GitHub timeline)
- [could] boards: Board created from a saved filter, no
- [could] comments: Link to a single comment, no
- [could] releases: Affects version, no  (no native field; label or leave out)
- [could] search: Filter email subscriptions, no
- [could] search: Shared filters, no
- [could] settings: Manage work types, no  (types are fixed (work-types.test.ts covers the fixed five only))
- [could] work items: Attachments, no  (no GitHub upload API; commit to a repo branch)
- [could] work items: Clone a work item, no
- [could] work items: Convert a subtask to an item and back, no
- [could] work items: Votes, no  (GitHub +1 reaction)
- [could] work items: Watcher list, no
- [could] workflow: Global transitions (any status to X), no
- [could] workflow: Separate workflow per work type, no
- [could] workflow: Transition screen that asks for fields, no
- [could] backlog: Version panel in the backlog, partial  (filter by version works through the Filter menu; missing: the version side panel)
- [could] comments: Reactions on comments, partial  (Worker reactions route only; missing: no UI and no test)
- [could] links: Link: relates to / clones / causes, partial  (Worker POST /items/:iid/relates (native relates to) and the item view lists Related; missing: no UI to add one; no clones / causes; no test)
- [could] ux: Dark mode, partial  (dark tokens built (prefers-color-scheme and data-theme); missing: no theme switch and no test)
- [could] work items: Move an item to another space (repo), partial  (Worker transfer route only (GitHub transferIssue); missing: no UI and no test)

Left out on purpose (not scored)
- Calendar view: excluded by the user
- Timeline / roadmap: excluded by the user
- Reports (burndown / velocity): excluded by the user
- Dashboards: excluded by the user
- Forms: excluded by the user
- Goals: excluded by the user
- Work log / time tracking: excluded by the user
- Comment visibility limited to a group or role: GitHub comments are visible to everyone with repo access
- Permission and notification schemes: GitHub repo roles replace them
- Automation rules: not board or issue management; maybe later
- Marketplace apps and Confluence / Bitbucket integration: the original's partner ecosystem
- Atlassian AI features: owned by the original

Yours, not in the original (not scored)
- Sign in with GitHub (OAuth app through the Go backend)
- Connect repos and choose which ones a space uses
- Browser push notifications
- Linked pull request moves the item's status automatically
- Permissions taken from GitHub repo roles
- Import from a Jira CSV export
```
