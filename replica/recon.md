# Recon map: Jira Cloud, boards and work management (web)

Scope: the board and issue-management slice. Spaces, boards (Scrum and Kanban), backlog, sprints, work items (types, hierarchy, fields, links, comments, labels, components, versions), statuses and workflows, search and saved filters, bulk edit, notifications and live updates.
Excluded by the user: calendar, timeline/roadmap, reports, dashboards, forms, goals, work log.
For: the user's team first, on their own GitHub repos. Opening it to other GitHub users later is not decided.
Date: 2026-12-09

Method: public sources only. Atlassian's Customer Agreement (effective 2026-10-01, section on restrictions) says customers must not "use the Products to develop a similar or competing product or service", so the user's own Jira account was **not** used. No screenshots were taken; `replica/screens/` is empty on purpose.

Build target (decided with the user): Svelte 5 single-page app on Cloudflare Pages, plus one Cloudflare Worker in TypeScript (Hono) with Durable Objects for live updates. All work data lives in GitHub. GitHub API limits are in [github-api-notes.md](github-api-notes.md).

## Sources

| # | source | URL | notes |
| --- | --- | --- | --- |
| 1 | help: complete a sprint | https://support.atlassian.com/jira-software-cloud/docs/complete-a-sprint/ | where open items go |
| 2 | help: start a sprint | https://support.atlassian.com/jira-software-cloud/docs/plan-a-sprint/ | start dialog, goal, dates |
| 3 | help: scrum backlog | https://support.atlassian.com/jira-software-cloud/docs/use-your-scrum-backlog/ | layout, ranking, multi-select, hidden items |
| 4 | help: kanban backlog | https://support.atlassian.com/jira-software-cloud/docs/use-your-kanban-backlog/ | intake sections |
| 5 | help: create a board | https://support.atlassian.com/jira-software-cloud/docs/create-a-board/ | creation, board filter, new vs classic view |
| 6 | help: configure columns | https://support.atlassian.com/jira-software-cloud/docs/configure-columns/ | status-to-column mapping, WIP limits |
| 7 | help: swimlanes | https://support.atlassian.com/jira-software-cloud/docs/configure-swimlanes/ | swimlane modes |
| 8 | help: custom filters | https://support.atlassian.com/jira-software-cloud/docs/configure-quick-filters/ | quick filters, now "custom filters" |
| 9 | help: customize cards | https://support.atlassian.com/jira-software-cloud/docs/customize-cards/ | card layout, colors, days in column |
| 10 | help: flag a work item | https://support.atlassian.com/jira-software-cloud/docs/flag-an-issue/ | flags |
| 11 | help: link work items | https://support.atlassian.com/jira-software-cloud/docs/link-issues/ | link types |
| 12 | help: create work item and subtask | https://support.atlassian.com/jira-software-cloud/docs/create-a-work-item-and-a-subtask/ | create dialog, subtasks |
| 13 | help: update details | https://support.atlassian.com/jira-software-cloud/docs/update-a-work-items-details/ | inline edit, parent, pinned fields |
| 14 | help: transition | https://support.atlassian.com/jira-software-cloud/docs/transition-an-issue/ | status changes, transition errors |
| 15 | help: list view | https://support.atlassian.com/jira-software-cloud/docs/what-is-the-list-view/ | table columns |
| 16 | help: bulk edit | https://support.atlassian.com/jira-software-cloud/docs/edit-multiple-issues/ | bulk operations, 1,000 item cap |
| 17 | help: advanced search | https://support.atlassian.com/jira-software-cloud/docs/what-is-advanced-search-in-jira-cloud/ | basic vs query search |
| 18 | help: manage filters | https://support.atlassian.com/jira-software-cloud/docs/manage-filters/ | saved filters, sharing |
| 19 | help: watch, share, comment | https://support.atlassian.com/jira-software-cloud/docs/watch-share-and-comment-on-a-work-item/ | watchers, @mentions, votes |
| 20 | help: attachments | https://support.atlassian.com/jira-software-cloud/docs/add-an-attachment-to-an-issue/ | limits |
| 21 | admin: notification schemes | https://support.atlassian.com/jira-cloud-administration/docs/configure-notification-schemes/ | events and recipients |
| 22 | admin: work types | https://support.atlassian.com/jira-cloud-administration/docs/what-are-issue-types/ | types, hierarchy |
| 23 | admin: statuses, priorities, resolutions | https://support.atlassian.com/jira-cloud-administration/docs/what-are-issue-statuses-priorities-and-resolutions/ | default values |
| 24 | help: team-managed workflows | https://support.atlassian.com/jira-software-cloud/docs/manage-how-work-flows-in-your-team-managed-project/ | statuses, transitions |
| 25 | admin: versions / release | https://support.atlassian.com/jira-cloud-administration/docs/manage-versions/ | version lifecycle |
| 26 | help: components | https://support.atlassian.com/jira-work-management/docs/organize-work-with-components/ | components |
| 27 | help: what is a space | https://support.atlassian.com/jira-software-cloud/docs/what-is-a-jira-software-project/ | spaces, keys |
| 28 | blog: work your way | https://www.atlassian.com/blog/jira/work-your-way | "issues" renamed "work items" |
| 29 | community: projects become spaces | https://community.atlassian.com/forums/Jira-articles/Evolving-Jira-terminology-Projects-will-soon-be-Spaces/ba-p/3034977 | rename |
| 30 | public REST API | https://developer.atlassian.com/cloud/jira/platform/rest/v3/ and https://developer.atlassian.com/cloud/jira/software/rest/ | data model |
| 31 | legal | https://www.atlassian.com/legal/atlassian-customer-agreement | why the account was not used |
| 32 | GitHub docs (target platform) | see github-api-notes.md | what GitHub can store |

Terminology now used by the original: projects are "spaces", issues are "work items", issue types are "work types", quick filters are "custom filters". The clone will pick its own words in replica-brand.

## Core loop

A team ranks work in a backlog, pulls it into a sprint, and moves each item across a board of its own statuses until it is done. In the clone, every one of those changes is a real GitHub issue or GitHub Project update.

## Screens

Global shell on every signed-in screen: top bar (logo, spaces, filters, search, "+ Create", notifications bell, avatar menu) and a space sidebar (Board, Backlog, List, Releases, Components, Settings).

| ID | screen | route / how to reach | purpose | key components | states seen |
| --- | --- | --- | --- | --- | --- |
| S01 | Sign in | `/` when signed out | GitHub sign-in, explain the access asked for | GitHub button, scope explainer | signed out, OAuth error, access denied, org approval needed |
| S02 | Spaces home | `/spaces` | list, star, switch and create spaces | space list, search, create button | empty, loading, error, no repos with write access |
| S03 | Create space | `/spaces/new` | pick repo(s), set name and key | repo picker (search, owner filter), key input | no repos, org needs approval, key taken |
| S04 | Create board | Boards > Create board | Scrum or Kanban, which repos, name | template cards, repo multi-select, progress steps | creating, partial failure |
| S05 | Board (Kanban, or Scrum active sprint) | `/s/:key/board` | move work through columns | filter bar (search, assignee avatars, custom filter buttons), sprint picker, columns with a drop zone per status, WIP header, swimlanes, cards, Complete sprint, view settings | empty, no active sprint, unmapped statuses hidden, column over max (red) / under min (yellow), several active sprints, read-only user, live change arriving, offline |
| S06 | Scrum backlog | `/s/:key/backlog` | rank work, plan sprints | sprint containers (name, dates, count, points, Start/Complete, menu), backlog section, inline create, checkboxes + bulk toolbar, epic panel, version panel | empty, no sprints, done items hidden, drag in progress |
| S07 | Kanban backlog | `/s/:key/backlog` when enabled | intake queue | "Backlog" and "Selected for development" sections, epic panel | disabled, empty |
| S08 | Board settings: columns and statuses | board menu > Board settings | map statuses to columns, add statuses, WIP limits | column lanes with draggable status chips, unmapped panel, add-status dialog with category, min/max inputs | admin only, deleting a status with items asks where to move them |
| S09 | Board settings: swimlanes, filters, cards, estimation | settings tabs | board behaviour | swimlane mode, filter list editor (name, query, description), card field pickers, color rules, estimation select | admin only, invalid query |
| S10 | Start sprint dialog | backlog > Start sprint | start a sprint | name, duration, start/end dates, goal | another sprint active, missing dates, no permission |
| S11 | Complete sprint dialog | board > Complete sprint | close a sprint | done/open counts, destination (backlog / future sprint / new sprint) | open subtasks block it, progress while moving items, partial failure |
| S12 | Create work item (quick and full) | "+ Create", `C` key, inline create | create work | space and type pickers, title, Markdown description, fields, create another, expand to full form | validation, no permission, created toast with link |
| S13 | Work item view (panel and page) | click card, row or key; `/s/:key/item/:n` | view and edit one item | parent breadcrumb, key + copy link, title, description, children list, linked items, attachments, status button, details (assignee, reporter, priority, labels, components, sprint, points, fix version, due date, type), watch/vote, activity tabs (all, comments, history), comment box | loading, not found, no access, resolved, transition error toast, changed elsewhere (live) |
| S14 | Transition screen | some status changes | ask for fields on a transition | small form modal | validation |
| S15 | Link dialog | item menu > Link | add a link | link type, item search, create new linked item | self link, duplicate link, 50-link GitHub cap |
| S16 | List view | `/s/:key/list` | table of items | column chooser, inline cell edit, sort, row menu, checkboxes, J/K keys | empty, loading, large lists |
| S17 | Search (all work) | `/search` | find items | basic/query toggle, field pickers, query input with autocomplete, results table, Save as, bulk change | invalid query, no results, query too complex for basic mode |
| S18 | Filters directory | `/filters` | manage saved filters | name, owner, shared, starred; search | empty |
| S19 | Bulk edit | multi-select > Bulk edit | edit many items | per-field operation (keep, add, remove, replace), review step, progress | throttling, partial failure report |
| S20 | Releases | `/s/:key/releases` | versions | list with status and progress, release dialog | disabled, overdue in red, empty |
| S21 | Components | `/s/:key/components` | manage components | table, create form, edit/delete menu | delete asks to move or unlink items |
| S22 | Workflow editor | space settings > Workflow | statuses and transitions | status list with category, from/to transition grid, global toggle | deleting a status that holds items |
| S23 | Space settings | `/s/:key/settings` | details, key, repos, work types, priorities, labels | forms and tables | admin only |
| S24 | Notifications inbox | bell icon | in-app notifications | list grouped by item, mark read | empty |
| S25 | Profile and notification settings | avatar menu | push on/off, which events, devices | toggles, device list | push unsupported (iPhone not added to Home Screen), permission denied |

## Flows

```
F01 First sign-in and connect a repo
    S01 -> GitHub consent -> S02 -> S03 -> S04 -> S05
    happy path clicks: about 8
    edge: org repos need the org owner to approve the OAuth app; read-only access;
          repo with no issues; reusing an existing GitHub Project

F02 Create a board
    S02 or board menu -> S04 -> S05
    happy path clicks: 4
    edge: Project created but a field fails; personal vs org owner

F03 Add a custom status ("Ready for testing") and map it to a column
    S05 -> S08 -> add status (category In progress) -> drag to column -> S05
    happy path clicks: about 6
    edge: renaming keeps items (option ids resent); deleting a status with items;
          the Status field edited on github.com at the same time

F04 Plan a sprint
    S06 create sprint -> drag ranked items in -> edit estimates inline
    happy path clicks: 2 + one drag per item
    edge: rank conflict with a teammate's drag; 80 writes a minute cap

F05 Start a sprint
    S06 -> S10 -> S05
    happy path clicks: 3
    edge: another sprint already active; dates missing

F06 Daily work: move a card and comment
    S05 drag card -> (S14 if the transition asks for fields) -> click card -> S13 comment with @mention
    happy path clicks: 1 per move, 3 to comment
    edge: drop on a column holding two statuses; WIP over max; card changed on
          github.com mid-drag; read-only user; transition not allowed

F07 Complete a sprint
    S05 -> S11 -> S06
    happy path clicks: 3
    edge: open subtasks; many open items (throttled moves); a move fails midway

F08 Create a work item
    "+ Create" -> S12 -> item shows on S05/S06 for everyone (live)
    happy path clicks: 3 to 4
    edge: created as a subtask; required fields; no permission

F09 Break down an epic
    S13 (epic) -> add child -> S12 story -> S13 story -> add subtasks
    edge: 100 children per parent; 8 levels deep

F10 Link and flag a blocker
    S13 -> S15 (blocked by) ; card menu -> Flag (optional comment)
    edge: 50 dependencies per type

F11 Find and save work
    S17 -> build query -> Save as -> S18
    edge: query parts GitHub search cannot do (filtered in the client); very large results

F12 Bulk update
    S06 / S16 / S17 multi-select -> S19 -> review -> progress
    edge: throttling; partial failure; items the user cannot edit

F13 Release a version
    S20 -> release dialog (move unresolved items) -> milestone closed

F14 Get notified of a change
    teammate moves my item -> GitHub webhook (org) or poll (personal) -> Durable Object ->
    card moves on every open board + push to assignee and watchers -> click opens S13
    edge: the change was made by me (no push); bursts (grouped into one notification)

F15 Kanban intake
    S07 drag to "Selected for development" -> S05
```

## Components

| component | variants | states | used on |
| --- | --- | --- | --- |
| Button | primary, secondary, subtle, danger, link | default, hover, focus, disabled, loading | all |
| IconButton | ghost, with tooltip | default, hover, focus, active, disabled | all |
| TopNav | signed in | menus open | all |
| SpaceSidebar | expanded, collapsed | active item | S05 to S23 |
| Avatar / AvatarGroup | sizes xs to lg, with overflow count | selected (as filter), unassigned | S05, S06, S13, S16 |
| StatusLozenge | to do (grey), in progress (blue), done (green) | default, interactive (opens transitions) | S05, S06, S13, S16 |
| PriorityIcon | highest, high, medium, low, lowest, custom | | cards, rows, S13 |
| WorkTypeIcon | epic, story, task, bug, subtask, custom | | cards, rows, S12, S13 |
| Card | compact, with extra fields, flagged, colored edge | default, hover, dragging, drop preview, selected, updated-live flash | S05, S07 |
| BoardColumn | single status, multi-status drop zones | over max, under min, collapsed, drop target | S05 |
| Swimlane | assignee, epic, query, "everything else" | collapsed | S05 |
| SprintContainer | active, future, closed | collapsed, drop target, over-full | S06 |
| BacklogRow | with checkbox, inline estimate | selected, dragging, editing | S06, S07 |
| FilterBar | search, avatar filter, custom filter buttons or dropdown | active filters, clear | S05, S06, S16 |
| Select / Dropdown | single, multi, searchable, user picker, label picker (create new) | open, loading, empty, error | everywhere |
| DatePicker | single date, range | invalid | S10, S13 |
| InlineEdit | text, number, Markdown, select | view, editing, saving, error | S13, S16 |
| MarkdownEditor | description, comment | write, preview, mentions popup | S12, S13 |
| Modal / Dialog | small, large, confirm | open, submitting, error | S04, S10, S11, S12, S14, S15, S19 |
| SidePanel | work item | open, loading | S05, S06, S16 |
| Tabs | underline | active | S09, S13 |
| Table | sortable, selectable, inline edit | empty, loading, paging | S16, S17, S18, S20, S21 |
| ContextMenu ("...") | card, row, sprint, column | open | S05, S06, S16 |
| Toast | success, error, info, with action (undo / view) | auto-dismiss, sticky | all |
| EmptyState | per screen, with action | | all |
| Skeleton / Spinner | card, row, panel | | all |
| ProgressBar | sprint, version, bulk job | | S06, S11, S19, S20 |
| Tooltip | | | all |
| KeyboardShortcuts | help dialog | | all |
| QueryInput | autocomplete | valid, invalid, suggestions | S17, S09 |
| NotificationItem | unread, read | | S24 |

## Inferred data model

Each entity lists the original's fields, then where the clone keeps it in GitHub.

```
User        id, name, avatar, email
            GitHub: the GitHub user (login, avatar_url, name)
            evidence: S13 assignee/reporter, REST API user fields
            confidence: high

Space       key, name, lead, repos
            GitHub: one or more repos; key, name and lead in space config
            evidence: source 27, S02, S03
            confidence: high (original) / medium (storage)

WorkItem    key, title, description, workType, status, priority, assignee, reporter,
            labels[], components[], fixVersion, affectsVersions[], parent, children[],
            links[], sprint, storyPoints, rank, dueDate, flagged, resolution,
            watchers[], votes, attachments[], created, updated
            GitHub: issue (title, body, issue type, assignees, author, labels,
            milestone, sub-issues, dependencies, state + state_reason, reactions)
            plus Project item fields (Status, Priority, Sprint iteration, Story points,
            Due date, position for rank). Flag and components as labels. Watchers in
            our backend.
            evidence: S12, S13, REST API Issue fields, sources 12, 13
            confidence: high

WorkType    name, icon, hierarchyLevel (epic 1, standard 0, subtask -1)
            GitHub: issue types (max 25); hierarchy enforced in the app
            evidence: source 22
            confidence: high

Status      name, category (to do, in progress, done)
            GitHub: option of the Project "Status" single-select field; category in
            board config; done category also closes the issue
            evidence: sources 6, 23, 24
            confidence: high (original) / medium (category storage)

Workflow    statuses[], transitions[{from[], to, global}]
            GitHub: none native; kept in board config and enforced by the app only
            evidence: source 24, REST API workflows
            confidence: high (original) / guess (enforcement on github.com: none)

Priority    name, color, order, isDefault
            GitHub: Project single-select "Priority" (or native issue field, to decide)
            evidence: source 23
            confidence: high

Resolution  done, won't do, duplicate, cannot reproduce
            GitHub: state_reason completed / not_planned / duplicate
            evidence: source 23
            confidence: high

Board       name, type (scrum, kanban), filter, columns[{name, statuses[], min, max}],
            swimlanes, customFilters[{name, query, description}], cardLayout,
            cardColors, estimation, kanbanBacklogEnabled
            GitHub: a GitHub Project per board + board config
            evidence: sources 5 to 9, REST API board config
            confidence: high (original) / medium (config storage)

Sprint      name, state (future, active, closed), startDate, endDate, completeDate, goal
            GitHub: Project iteration (title, start, duration); state, goal and
            completeDate in board config
            evidence: sources 1, 2, REST API sprint
            confidence: high (original) / medium (state storage)

Version     name, description, startDate, releaseDate, released, archived
            GitHub: milestone (title, description, due_on, state); start and archived
            in config
            evidence: source 25
            confidence: high

Component   name, description, lead, defaultAssignee
            GitHub: label with a "component:" prefix; lead and default assignee in config
            evidence: source 26
            confidence: medium

Link        type (blocks, duplicates, relates, clones, causes...), inward, outward
            GitHub: blocks = issue dependencies; duplicates = close as duplicate;
            others = hidden block in the issue body (guess, to decide)
            evidence: source 11
            confidence: high (original) / guess (storage of other types)

Comment     author, body, created, updated, visibility
            GitHub: issue comment (Markdown). Visibility limits cannot be cloned.
            evidence: source 19
            confidence: high

SavedFilter name, query, owner, sharedWith, starred
            GitHub: shared filters in board/space config; personal ones in our backend
            evidence: source 18
            confidence: medium

Notification event, item, actor, recipient, read
            GitHub: none; our backend (Durable Object / KV) + Web Push
            evidence: source 21
            confidence: high
```

Relationships: Space 1-n Board, Board 1-n Sprint, Board 1-n Column n-n Status, Space 1-n WorkItem, WorkItem 1-n WorkItem (parent/children), WorkItem n-n WorkItem (links), WorkItem 1-n Comment, Space 1-n Version, Space 1-n Component, User n-n WorkItem (assignee, watcher), User 1-n SavedFilter.

Open question for replica-architect: where board and space config lives inside GitHub (options: a hidden JSON block in the GitHub Project README, or a config file in a repo).

## Feature matrix

See `features.csv`. Must: 47, should: 34, could: 27, skip: 12.

## Out of scope (cannot or should not be cloned)

- Excluded by the user: calendar, timeline/roadmap, reports and dashboards, forms, goals, work log and time tracking.
- Comment visibility limited to a group or role: GitHub comments are visible to everyone with repo access.
- Permission schemes and notification schemes: GitHub repo roles replace them.
- Automation rules: not part of board and issue management; maybe later.
- Marketplace apps, Confluence and Bitbucket integrations, Atlassian AI: the original's ecosystem.
- The original's name, logo, icons, illustrations, fonts and wording: replica-brand gives the clone its own.

## Size

Screens 25, flows 15, entities 16.

Hard parts:
1. Fitting Jira's model onto GitHub Projects: status options are replaced as a whole list, sprints are date-based iterations without a state, and board config needs a home inside GitHub.
2. Live sync: webhooks only for org-owned Projects, polling for personal ones, and two people editing the same item.
3. Search: our own query language split between GitHub search, Project item filters and client-side filtering.
4. Rate limits on bulk work: 80 writes a minute, which shapes complete-sprint and bulk edit.
5. Attachments: GitHub has no upload API.
6. Trust: the GitHub OAuth app needs the broad `repo` scope.

Size: **L** (about a quarter) for the full matrix. The 47 must-rows alone are **M** (a few weeks).
