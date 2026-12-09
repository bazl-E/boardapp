# Test plan: boardapp

Build: 21061db  Date: 2026-12-09  Env: local, mock mode (`VITE_MOCK=1`, in-memory API, seed in `app/src/lib/mock/seed.ts`), Chromium only

How to run: `npx playwright test` from the repo root (it builds a snapshot of `app/` in mock mode and serves it on :4174, see `e2e/serve-mock.sh`). `E2E_DEV=1 npx playwright test` uses the Vite dev server on :5174 instead. Use `--workers=2` at most on this shared Mac.

Every spec fails on console errors, uncaught page errors and 5xx responses (`e2e/fixtures.ts`). Each test gets a fresh browser context, so a fresh copy of the seed.

Columns:
- **auto**: `e2e` = automated in the named spec; `real` = needs real GitHub (sign-in, Projects API, webhooks), run by hand with the `/dev/smoke` page or on a deploy; `manual` = a person checks it; `later` = feature not built yet.
- **result** (run of 2026-12-09 13:10): pass, `BUG-NN` (known bug, test kept with `test.fail()`), or blank when not run.

Seed facts the tests rely on: space APP, active sprint "APP Sprint 1" with APP-4 to APP-15, "APP Sprint 2" (future) with APP-16 to 18, backlog APP-19 to 24, epics APP-1 to 3, signed-in user alex-dev (Alex Moreno).

## F01 First sign-in and connect a repo

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F01-H1 | happy | `/` , Sign in with GitHub, consent, back to `/spaces` | spaces list, session cookie set | real | |
| F01-E1 | edge: org needs the owner to approve the OAuth app | sign in as a member of a restricted org | org shown as blocked with an explanation | real | |
| F01-E2 | edge: read-only repo | open a space whose repos you can only read | read-only banner, no drag, no create | real | |
| F01-E3 | edge: signed out | open `/s/APP/board` without a session | redirect to `/?next=/s/APP/board` | e2e states ST-7 | pass |
| F01-E4 | edge: expired session (401 on any call) | revoke the token, click around | back to sign in, `next` kept | real | |
| F01-N1 | negative: user denies consent | press Cancel on GitHub | sign-in page with a message, no session | real | |

## F02 Create a board (space)

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F02-H1 | happy | `/spaces/new`, pick owner and repo, name, key, Scrum, create | progress steps, then the board | real (mock possible, not automated yet) | |
| F02-E1 | edge: no spaces yet | `/spaces` with no spaces | empty state with "Create your first space" | e2e states ST-1 | pass |
| F02-E2 | edge: a step fails midway (field creation) | GitHub errors on one step | retry continues from that step, no duplicate Project | real | |
| F02-E3 | edge: key rules | key with lowercase, 1 or 11 letters | refused with a message | manual | |
| F02-N1 | negative: unknown space key in a URL | `/s/NOPE/board` | "No space called NOPE" with a link to the spaces | e2e states ST-5 | pass |

## F03 Add a custom status and map it to a column

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F03-H1 | happy | settings: create "Ready for Testing" (In progress), drag it into a column, save | status exists with that category, mapped to the column | e2e settings | pass |
| F03-H2 | happy: rename a status | Rename "In Review" to "Code review" | items keep the status (option id kept) | e2e settings | pass |
| F03-H3 | happy: rename a column | change a column name, save | board shows the new name with the same cards | e2e settings | pass |
| F03-H4 | happy: WIP limits | To Do max 2, save | board header shows "4 of max 2", over-limit colours, screen reader text | e2e settings | pass |
| F03-H5 | happy: custom filter | add "Riya" with `assignee = riya-k`, save | button on the board filters to Riya's items | e2e settings | pass |
| F03-E1 | edge: delete a status with items | Delete "Ready for Testing" | asks where to move its 2 items, moves them, then deletes | e2e settings | pass |
| F03-E2 | edge: duplicate status name | create "done" | refused with a message | e2e settings | pass |
| F03-E3 | edge: min above max | min 5, max 2 | error listed, Save disabled | e2e settings | pass |
| F03-E4 | edge: quick filter without a query | name only | error listed, Save disabled | e2e settings | pass |
| F03-E5 | edge: Status field edited on github.com at the same time | rename an option on GitHub while settings are open | 409 on save, "reload" offered | real | |
| F03-N1 | negative: non-admin | open settings as a writer | read-only notice, no controls | manual (mock permission is admin) | |

## F04 Plan a sprint

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F04-H1 | happy | backlog: Create sprint, drag two backlog rows into it | new sprint with "(2 items)", items moved | e2e backlog | pass |
| F04-H2 | happy: rank | drag APP-23 above APP-19 in the backlog | new order, kept after reload | e2e backlog | pass |
| F04-H3 | happy: inline create | "+ Create" in the backlog section | new row appears without reload, no sprint | e2e create F08-H5 | pass |
| F04-E1 | edge: rank conflict with a teammate | two tabs drag the same item | last write wins, both tabs converge after the live hint | real | |
| F04-E2 | edge: 80 writes a minute cap | drag 100 items quickly | slows down, no lost moves | real | |
| F04-E3 | edge: counts and points | open the backlog | each container shows its item count and point total | e2e backlog F06-H0 | pass |

## F05 Start a sprint

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F05-H1 | happy | complete Sprint 1, Start Sprint 2: name, 1 week, custom end, goal | board shows the new name, goal and its 3 items | e2e backlog | pass |
| F05-E1 | edge: end before start | custom end date before the start | refused with a message | e2e backlog | pass |
| F05-E2 | edge: change the start date | set Start date in the dialog | other fields kept, end follows the duration | e2e backlog | BUG-04 |
| F05-E3 | edge: another sprint already active | open the backlog with Sprint 1 active | "Start sprint" on Sprint 2 disabled with a reason | e2e backlog F06-H0 | pass |
| F05-E4 | edge: time zones | start a sprint near midnight IST and UTC | same dates for everyone (dates are plain dates) | manual | |

## F06 Daily work: move a card and comment

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F06-H1 | happy: columns | open the board | columns from the config, active sprint cards only, epics hidden | e2e board | pass |
| F06-H2 | happy: move | drag APP-7 to Done | card in Done, status Done in the panel, kept after reload | e2e board | pass |
| F06-H3 | happy: rank in a column | drag APP-14 above APP-7 | new order, kept after reload | e2e board | pass |
| F06-H4 | happy: open | click a card | side panel with title and comments, `?item=7` in the URL, Escape closes | e2e board | pass |
| F06-H5 | happy: edit title | click title, type, Enter | title saved on panel, card and server | e2e item | pass |
| F06-H6 | happy: edit description | click description, Markdown, Save | rendered Markdown | e2e item | pass |
| F06-H7 | happy: status from the panel | Status menu, In Review | lozenge changes, card moves column, activity logged | e2e item | pass |
| F06-H8 | happy: details | priority, Assign to me, label, points, sprint | all saved; card name updates; moving to another sprint removes the card | e2e item | pass |
| F06-H9 | happy: comments | add, edit own, delete own (confirm) | each change shows at once; others' comments have no Edit | e2e item | pass |
| F06-H10 | happy: close with a resolution | Close, Won't do | "Resolved: won't do", issue closed as not planned | e2e item | pass |
| F06-H11 | happy: close as duplicate | Close, Duplicate of, pick APP-12 | "Resolved: duplicate" | e2e item | pass |
| F06-H12 | happy: full page | `/s/APP/item/7`, and "Open full page" from the panel | full page with details | e2e item | pass |
| F06-E1 | edge: WIP over max | drag a third card into Ready for Testing (max 2) | header warns "3 of max 2", screen reader name says over the limit | e2e board | pass |
| F06-E2 | edge: column with two statuses | drop on the "In Review" zone of In Progress | status In Review | e2e board | pass |
| F06-E3 | edge: Escape while editing the title | edit, Escape | edit dropped | e2e item | BUG-03 |
| F06-E4 | edge: empty comment | spaces only | Comment button disabled | e2e item | pass |
| F06-E5 | edge: card changed on github.com mid-drag | change status on GitHub during a drag | drop applies, then the live hint corrects | real | |
| F06-E6 | edge: read-only user | open the board with read access | no drag, no create, banner | manual (needs a read-only mock space) | |
| F06-E7 | edge: @mention | type `@ri` in a comment | member list, picks riya-k | manual | |
| F06-N1 | negative: move rejected by GitHub | `__mock.failNext = 'POST /items/:iid/rank'`, drag | card goes back, error toast | e2e board | pass |

## F07 Complete a sprint

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F07-H1 | happy: to the backlog | Complete Sprint 1, destination Backlog | "2 done and 10 open", open items in the backlog, board says no sprint is running | e2e backlog | pass |
| F07-H2 | happy: to a new sprint | destination "A new sprint" | new sprint holds the 8 open rows | e2e backlog | pass |
| F07-E1 | edge: many open items (throttled) | 200 open items | progress bar, "slowing down" when told to wait | real | |
| F07-E2 | edge: a move fails midway | batch returns partial errors | count of failed items, they stay in the backlog | manual (mock `failNext` on `/batch`) | |
| F07-E3 | edge: open sub-tasks | complete a sprint whose story is done but sub-task open | sub-task moves with the rest | manual | |

## F08 Create a work item

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F08-H1 | happy: quick create | top bar Create, title, Create | toast "APP-26 created", row in the backlog without reload | e2e create | pass |
| F08-H2 | happy: `c` shortcut | press c on the board, Escape | dialog opens and closes; typing c in a field does not open it | e2e create | pass |
| F08-H3 | happy: full form | Bug, priority, new label, assignee, points, parent, sprint, description | card on the board with all fields | e2e create | pass |
| F08-H4 | happy: inline in a column | Create at the bottom of To Do | card in To Do, in the active sprint | e2e create | pass |
| F08-H5 | happy: inline in the backlog | Create in the backlog section | row in the backlog | e2e create | pass |
| F08-E1 | edge: empty title | spaces only | "Give the work item a title." | e2e create | pass |
| F08-E2 | edge: double click, emoji and accents, Create another | double click Create on "First of two ✨ café" | one item, dialog stays open and empties | e2e create | pass |
| F08-E3 | edge: keyboard only | open with c, type | title field has focus | e2e create | BUG-02 |
| F08-E4 | edge: very long title | 300 characters | input stops at 256 | manual | |
| F08-E5 | edge: new item appears for a teammate | create in tab A | tab B shows it (live hint) | real | |
| F08-N1 | negative: no permission | read-only space | warning, Create disabled | manual | |

## F09 Break down an epic

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F09-H1 | happy | APP-12: Add sub-task | "1 of 4 done", card shows 1/4, sub-task in the same sprint | e2e item | pass |
| F09-H2 | happy: set a parent | full form Parent = APP-2 | parentId set | e2e create F08-H3 | pass |
| F09-E1 | edge: 100 children, 8 levels | GitHub sub-issue limits | clear error at the limit | real | |

## F10 Link and flag a blocker

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F10-H1 | happy | Link, Is blocked by, APP-10; then remove | "Blocked by APP-10", then "No linked items." | e2e item | pass |
| F10-H2 | happy: flag | Flag, then Remove flag | card name says flagged, then not | e2e item | pass |
| F10-E1 | edge: 50 dependencies per type | add a 51st | clear error | real | |

## F11 Find and save work (board and backlog filters)

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F11-H1 | happy: text search | "redirect" | only APP-7, "Showing 1 of 12", query in the URL | e2e filters | pass |
| F11-H2 | happy: assignee avatars | Sam; Sam + Riya; Unassigned | 2; 7; 2 cards | e2e filters | pass |
| F11-H3 | happy: Only my items | click | alex-dev's 4 cards | e2e filters | pass |
| F11-H4 | happy: filter menu | type Bug, priority Highest, status, label ux, Only flagged | the right cards each time, "Filter (1)" badge | e2e filters | pass |
| F11-H5 | happy: by epic | Filter, Epic APP-1 | APP-4 to APP-7 | e2e filters | BUG-01 |
| F11-H6 | happy: by sprint (backlog) | Filter, APP Sprint 2 | only Sprint 2 rows | e2e filters | pass |
| F11-H7 | happy: custom filter button | "Bugs" | 2 cards | e2e filters | pass |
| F11-H8 | happy: clear all | Clear filters | all 12 cards, toggles off | e2e filters | pass |
| F11-H9 | happy: URL round trip | filter, reload, open the URL in a new tab | same filter both times | e2e filters | pass |
| F11-E1 | edge: no match, emoji | "zzz no such thing 🚀" | no cards, Clear works | e2e filters | pass |
| F11-E2 | edge: global search and saved filters (S17, S18) | top bar search, Save as | results page, saved filter listed | later / manual | |
| F11-E3 | edge: query parts GitHub cannot search | query with a field filter | filtered in the client | real | |

## F12 Bulk update

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F12-H1 | happy: move | Cmd/Ctrl-click 2 backlog rows, Move to Sprint 2 | "Move: 2 items updated", rows in Sprint 2, bar closes | e2e backlog | pass |
| F12-H2 | happy: range and priority | click, Shift-click, Priority Highest | 3 items Highest, others unchanged | e2e backlog | pass |
| F12-E1 | edge: Escape | select, Escape | selection cleared | e2e backlog | pass |
| F12-E2 | edge: throttling and partial failure | batch with `retryAfter` and errors | progress, waits, failed count | real (mock possible) | |

## F13 to F15

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| F13-H1 | Release a version | versions screen, release dialog | milestone closed, unresolved items moved | later | |
| F14-H1 | Notified of a change | teammate moves my item | card moves live, push to assignee and watchers, not to the actor | real | |
| F14-E1 | burst of changes | 10 moves in a second | one grouped notification | real | |
| F15-H1 | Kanban intake | Kanban space, drag to "Selected for development" | card on the board | manual (seed is Scrum) | |

## States, mobile, accessibility

| case | type | steps | expected | auto | result |
| --- | --- | --- | --- | --- | --- |
| ST-1 | no spaces | seed with no spaces | empty state with a create link | e2e states | pass |
| ST-2 | empty space | seed with no items | columns say "Drop work here", backlog says it is empty | e2e states | pass |
| ST-3 | no active sprint | close the active sprint | "No sprint is running", link to the backlog | e2e states | pass |
| ST-4 | item not found | `/s/APP/item/999`, `?item=999` | "Work item not found" on the page and in the panel | e2e states | pass |
| ST-6 | phone width 375px | open the board | drawer sidebar, board scrolls sideways, panel full screen | e2e states | pass |
| ST-6b | phone width: page scroll | swipe the page | page does not scroll sideways | e2e states | BUG-05 |
| ST-8 | offline | go offline | offline banner, changes fail with a message | manual | |
| ST-9 | slow network | throttle to 3G | skeletons, no double submits | manual | |
| A11Y-1 | one h1, named controls, visible focus | spaces, create space, board, backlog, settings, item page, search, sign in | one h1, every button, link and field named, focus ring after Tab | e2e a11y | pass |
| A11Y-2 | dialog focus | open Create with Enter, Tab 15 times, Escape | focus stays in the dialog, returns to the Create button | e2e a11y | pass |
| A11Y-3 | screen reader pass | VoiceOver through F06 | cards and columns read well | manual | |
| SEC-1 | second user's data | user B opens user A's space URL | "No space called" or 403, nothing leaks | real | |
| SEC-2 | CSRF | POST without `X-Boardapp` | 403 | covered by worker tests | |
