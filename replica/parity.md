# Jira parity: flows and layout

What a daily Jira user expects, flow by flow, against what the app does. We match structure, field names,
order, defaults, button placement and shortcuts. We keep our own look (design tokens, Inter, Lucide and our
own type and priority icons) and our own wording for help text and empty states. Sources: the public help
pages in recon.md (rows 1 to 19) as summarised in recon.md's screen inventory (S11 to S13), plus working
knowledge of Jira Cloud. The pages could not be re-read in this pass (web fetching was blocked in the
worker session), so a reviewer with web access should spot-check rows 12, 13, 3 and 19. No Jira account was used.

Status key: **done** (changed in this pass), **same** (already matched), **differs** (left, with the reason).

## 1. Create a work item (including a Bug)

| Jira | App before | Now |
|---|---|---|
| One modal with the full form, opened by Create or `c` | Quick form (space, type, title), "More fields" for the rest | **done**: full form, no "More fields" |
| Order: Space, Work type, then Status, Summary, Description, then the details | Space, type, Title, then fields in our own order | **done**: same order; Title renamed **Summary** |
| Details order: Assignee (with "Assign to me"), Labels, Parent, Sprint, Story points, Reporter, Priority, Due date, Components, Fix versions | Assignee, Priority, Sprint, Story points, Due date, Parent, Labels; no Reporter, Components or Fix versions | **done**: Jira's order; Reporter shows you (read only); Components (multi) and Fix versions added |
| Required fields marked with an asterisk | "(required)" on Title only | **done**: asterisks plus a note at the top |
| "Create another" bottom left, Cancel and Create bottom right | same | **same** |
| Bug: Environment field, steps in the description | nothing type specific | **done**: Environment shows for Bug only; Description starts with our steps / expected / actual template (dropped if left untouched); Environment is saved as a section of the description |
| Sub-task: Parent required | Parent optional | **done**: Parent marked required; Create refuses without one |
| Epic: no Parent | Parent shown | **done**: Parent hidden for Epic |
| Status defaults to the first "to do" status | no status field (server default) | **done**: Status select, defaults to the first to-do status (or the column you created from) |

Differs: no attachments in the dialog (GitHub issue uploads need a browser session on github.com);
Environment is part of the description, not a separate field (GitHub issues have no such field).

## 2. Create a sub-task

Jira: from the parent's "Add sub-task" (or Create with type Sub-task and a parent). App: **done**, an
"Add sub-task" button in the action row under the summary opens an inline row in Child work items; Create with
type Subtask requires a parent.

## 3. Work item view and editing

| Jira | Now |
|---|---|
| Breadcrumb: space / parent key / item key | **done** (parent link shown when there is one) |
| Summary, then an action row (add sub-task, link work item, more) | **done**: Add sub-task, Link work item, Flag |
| Left column: Description, Child work items with a progress bar, Linked work items, Activity | **done** (section names match Jira's) |
| Activity: All / Comments / History, comment box at the top, newest first | **done** (Comments is the default tab) |
| Right column: Status button with the transitions at the top | **done**: Status button lists the other statuses; Resolve menu beside it |
| Collapsible Details: Assignee, Labels, Parent, Sprint, Story points, Reporter, Priority, Due date, Components, Fix versions | **done**, inline editing for each, "Assign to me" under Assignee |
| Created and Updated under the panel | **done** |
| "..." actions menu (flag, copy link, delete) | **done** (`.` opens it) |

Differs: no pinned fields, no "Configure" for the panel, no work log or votes (no GitHub equivalent). In the
narrow side panel the columns stack (status under the action row, Details after Description), as Jira's
own narrow view does.

## 4. Transition

Jira: the status button in the item view, drag on the board, or the status column in the list.
App: **same** for all three; the item menu hides the current status like Jira's transition list. Restricted
workflows already show only allowed moves on the board.

## 5. Comment

Jira: box at the top of Comments, `m` to jump there, newest first, edit and delete your own.
App: **done** (`m`, newest first); @mentions and Markdown preview already existed.

## 6. Link work items

Jira: "Link work item" in the action row, choose the link type, search for the item.
App: **done** (moved to the action row); types limited to blocks / is blocked by (GitHub's issue dependencies),
relates to is read only.

## 7. Board: drag and quick filters

| Jira | Now |
|---|---|
| Column headers in capitals with counts | **done** |
| "+ Create" at the bottom of the first column (others on hover) | **done** |
| Quick filter row: search, avatars, custom filters, Filter menu | **same** |
| Sprint name, days remaining, Complete sprint top right | **done** ("N days remaining", Complete sprint as the primary button) |
| Card: summary; labels and epic lozenge; type, key, priority, points, assignee | **done** (epic lozenge added in our epic colour) |

## 8. Backlog planning

| Jira | Now |
|---|---|
| Sprint containers: chevron, name, dates, count, status totals, Start / Complete sprint, "..." | **done**: to do / in progress / done point totals added |
| Row: type, key, summary, epic lozenge, status, points, priority, assignee | **same** (epic lozenge restyled like the card's) |
| "Create sprint" in the backlog header, inline "+ Create" | **same** |

## 9. Start and complete sprint

Jira: Start sprint dialog (name, duration, start, end, goal); Complete sprint moves open work to the backlog,
the next sprint or a new sprint. App: **same** (already built to the help pages).

## 10. Search

Jira: `/` focuses search; basic and query search; saved filters under Filters.
App: **same** for `/` and search; **done**: a Filters menu in the top bar (View all filters, Search work items).

## Navigation and keyboard

- Top bar: logo, space switcher, **Filters** (new), search, Create, notifications, profile. Differs: no
  "Your work" or dashboards (out of scope).
- Space sidebar: **done**, grouped as Planning (Backlog, Board, List), Development (Releases, Components),
  then Space settings. The Backlog link hides for kanban boards without a backlog, as in Jira.
- Keys: `c` create, `/` search, `j` / `k` next and previous item (board and backlog), `i` assign to me,
  `a` assign, `m` comment, `.` actions, `Esc` close, `?` list. All **done**.
