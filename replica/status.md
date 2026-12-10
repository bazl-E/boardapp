# Status

2026-12-09, at commit 53edf52 (all round 3 work committed: board, item, space, media viewer, ZIP download,
reports, MCP, security hardening, UI polish, confirm dialogs). `clone` in `replica/features.csv` was refilled from
the code and tests at this commit: `yes` means built and covered by a unit or e2e test (or the real-GitHub smoke
run), `partial` notes say what is missing. The Reports rows that the user had excluded are now in scope and scored.
New rows: media viewer, download all as ZIP, the MCP server and its four tool groups, Connected apps, reports
charts and export, rate limits and token redaction (command palette, CSV import and automation already had rows).

## Summary

Parity **93.8 / 100**. 191 features counted (15 skipped on purpose). Up from 79.5 at 55dbcab.

| priority | done (original features) | new for this app |
| --- | --- | --- |
| must | 45 of 45 | 3 of 3 |
| should | 62 of 63 (1 partial) | 8 of 8 |
| could | 57 of 83 (11 partial, 15 no) | 3 of 3 |

All must-haves are done, so the parity script no longer reports "Not shippable".

## Still missing or partial (priority order)

### Should
1. Child item table with progress and columns (partial): progress bar and struck-through done children are built;
   no way to choose the table's columns.

### Could, partial
2. Reports (burndown / velocity): velocity, cycle time, cumulative flow, created vs resolved built; no sprint burndown chart.
3. Dashboards: the Reports tab has fixed tiles and charts; no configurable dashboards.
4. Automation rules: PR rules and smart commits only; no general trigger / condition / action builder.
5. Board created from a saved filter: board query works; no "create board from a saved filter" flow.
6. Link relates to / clones / causes: relates to (and Clone / Split relate) built; no causes link type.
7. Keyboard field edits: s / l / p / w / a / i and the . menu; no direct parent / sprint / due / link keys.
8. Per-space notification rules: per-user preferences only.
9. JQL fields: space, link type, hierarchy level and lastViewed missing (description, comment, creator, resolved, linked, votes work).
10. JQL watched / voted / history / linked / parentEpic functions: the field forms work, the function forms do not.
11. Manage work types: custom label types with a level; no icons and no native GitHub issue type creation (org admin).
12. Workflow rules: restricted transitions enforced; no who-can-move, required field or assign-on-move rules.

### Could, not built
13. Days-in-column indicator (the reports history route could feed it).
14. Card covers.
15. Bulk move to another space.
16. Manual rank by dragging list rows.
17. Link to a single comment.
18. Transition screen that asks for fields.
19. Pin a field, find a field, field layout per work type (three rows).
20. JQL version functions; JQL standardWorkTypes / subtaskWorkTypes / componentsLeadByUser.
21. Custom space templates.
22. Email notifications and filter email subscriptions (need an email provider).
23. Working days for sprints (reports count calendar days).

## What GitHub cannot support (not scored)

- Comment visibility by group or role; security levels, classification, redaction: no per-comment or per-issue
  visibility inside a repo.
- Restrict access to a work type; permission and notification schemes; adding people to a space: access comes from
  GitHub repo roles.
- Customize the resolution list: GitHub `state_reason` is a fixed set. Custom emojis: reactions are a fixed set.
- Filter RSS feeds and admin management of others' filters: no org-level filter admin.
- Marketplace, Confluence / Bitbucket, security vulnerabilities panel, Atlassian AI: partner or owner features.
- Still excluded by the user: calendar, timeline, forms, goals, work log.
- Limits inside built features: report history is the first 100 timeline events per issue, and only Status has
  field history on GitHub (velocity uses each item's current Sprint); PDFs show a file card, not a preview.

## Tests (main session's clean run at 53edf52)

- Typecheck (`pnpm -r typecheck`): 0 errors.
- Unit: shared 154, app 226, worker 318, all passing.
- Playwright: 230 passed, 0 failed; 125 visual screenshot tests (`@visual`) skipped by default.

## parity.py output

```
Parity: 93.8 / 100

features 93.8  (191 counted, must-haves 45 of 45 done)

By area, weakest first
- automation                    50.0  (1 features)
- reports                       60.0  (5 features)
- notifications                 81.2  (5 features)
- search                        81.8  (15 features)
- comments                      87.5  (4 features)
- settings                      88.5  (8 features)
- workflow                      90.0  (8 features)
- list                          90.0  (8 features)
- bulk                          90.9  (7 features)
- links                         92.9  (4 features)
- boards                        95.0  (5 features)
- work items                    95.3  (45 features)
- board                         95.7  (23 features)
- navigation                    96.2  (8 features)
- spaces                       100.0  (2 features)
- board settings               100.0  (4 features)
- backlog                      100.0  (15 features)
- sprints                      100.0  (10 features)
- releases                     100.0  (3 features)
- components                   100.0  (1 features)
- realtime                     100.0  (2 features)
- integrations                 100.0  (4 features)
- ux                           100.0  (3 features)
- fields                       100.0  (1 features)

Missing, in build order
- [should] work items: Child item table with progress and columns, partial  (children listed with an N of M done progress bar and done ones struck through (ItemView.svelte); missing: choosing the table's columns (status / assignee / priority))
- [could] board: Card covers (image on the card), no  (first image attachment as cover)
- [could] board: Days-in-column indicator, no  (needs status-change times from the GitHub timeline (reports history route could feed it))
- [could] bulk: Bulk move to another space, no  (transfer route per item through /batch)
- [could] comments: Link to a single comment, no
- [could] list: Manual rank by dragging list rows, no  (POST /items/:iid/rank)
- [could] notifications: Email notifications, no  (needs an email provider; GitHub already emails participants)
- [could] reports: Working days for sprints, no  (now in scope with reports; reports count calendar days)
- [could] search: Filter email subscriptions, no  (needs an email provider)
- [could] search: JQL functions standardWorkTypes / subtaskWorkTypes / componentsLeadByUser, no
- [could] search: JQL version functions (released / unreleased / latest / earliest), no  (from milestones)
- [could] settings: Custom space templates, no  (saved config presets used by create space)
- [could] work items: Configure field layout per work type, no  (board config per type)
- [could] work items: Find a field in the item view, no
- [could] work items: Pin a field to the top of the item view, no  (per-user setting)
- [could] workflow: Transition screen that asks for fields, no
- [could] automation: Automation rules, partial  (Automation screen: PR opened / merged rules and smart commits as a consenting admin with a log (bc01a04 and 3745860); automation.test.ts; missing: a general rule builder (trigger / condition / action))
- [could] boards: Board created from a saved filter, partial  (board query (Board.filter) limits a board to matching items (912dc4b; board-round3.spec.ts); missing: pick a saved filter to create a board from)
- [could] links: Link: relates to / clones / causes, partial  (relates to with UI (e0ed621; item-features.spec.ts); Clone and Split create a related item; missing: a causes link type)
- [could] navigation: Keyboard field edits for the selected item (status / parent / sprint / due / labels / priority / link), partial  (s / l / p / w / a / i and . actions menu (6664f6f); missing: direct keys for parent / sprint / due / link)
- [could] notifications: Per-space notification rules (event to recipients), partial  (per-user prefs exist; missing: space-level rules)
- [could] reports: Dashboards, partial  (Reports tab gives summary tiles and charts per space; missing: configurable dashboards with gadgets)
- [could] reports: Reports (burndown / velocity), partial  (Reports tab: velocity per sprint / cycle time / cumulative flow / created vs resolved (e46cd23); shared reports.test.ts; e2e reports.spec.ts; missing: sprint burndown chart)
- [could] search: JQL fields description / comment / creator / resolved / space / link type / hierarchy level / votes / lastViewed, partial  (description / comment / creator / resolved / linked / votes work (a45fd4d and f04cde2); missing: space / link type / hierarchy level / lastViewed)
- [could] search: JQL functions watchedWorkItems / votedWorkItems / workItemHistory / updatedBy / linkedWorkItems / parentEpic, partial  (fields watcher / linked / parentEpic / votes cover the same ground (7b23e87 and f813e86); missing: the function forms)
- [could] settings: Manage work types, partial  (custom label work types with a level on the Fields screen (b05d848; work-types-custom.test.ts); missing: icons and native GitHub issue type creation (needs org admin))
- [could] workflow: Workflow rules (restrict who moves / require a field / assign on move), partial  (restricted transitions per status and work type are enforced; missing: who-can-move / required field / assign on move rules)

Left out on purpose (not scored)
- Calendar view: excluded by the user
- Timeline / roadmap: excluded by the user
- Forms: excluded by the user
- Goals: excluded by the user
- Work log / time tracking: excluded by the user
- Comment visibility limited to a group or role: GitHub comments are visible to everyone with repo access
- Permission and notification schemes: GitHub repo roles replace them
- Marketplace apps and Confluence / Bitbucket integration: the original's partner ecosystem
- Atlassian AI features: owned by the original
- Customize the resolution list: GitHub state_reason is a fixed set
- Security level / classification / redaction / custom emojis: no per-issue visibility or custom reactions on GitHub
- Filter RSS feed and admin management of others' filters: no org-level filter admin; low value
- Restrict access to a work type: access comes from GitHub repo roles
- Add people to the space: managed on GitHub repo access
- Security vulnerabilities panel: partner feature; out of scope

Yours, not in the original (not scored)
- Sign in with GitHub (OAuth app through the Go backend)
- Connect repos and choose which ones a space uses
- Browser push notifications
- Linked pull request moves the item's status automatically
- Permissions taken from GitHub repo roles
- Import from a Jira CSV export
- MCP server for AI agents (OAuth 2.1 with PKCE / scopes / space allow-list / audit)
- MCP read tools (items / search / spaces / sprints / comments; 23 tools)
- MCP write tools (create / edit / move / comment / bulk; 38 tools)
- MCP admin tools (space / board / workflow settings; 15 tools)
- MCP report tools (velocity / cycle time / time in status / workload / cumulative flow)
- Connected apps page (grants / scopes / spaces / last use / audit / revoke)
- API rate limits with a friendly 429 message
- Token-shaped text redacted from API errors and MCP results
```

## Update after round 4 (2026-12-10, commit 17a04a0)

Parity **99.6 / 100** (191 features counted, 15 skipped because GitHub cannot support them).

| priority | done |
| --- | --- |
| must | 48 of 48 |
| should | 71 of 71 |
| could | 83 of 86 (3 partial) |

Still partial (could-haves): a few history-based query functions (`watchedWorkItems`, `votedWorkItems`, `workItemHistory`; the `watcher`, `votes` and `updatedBy()` forms cover the same searches), the `hierarchyLevel` and link-type fields in cross-space search, and a direct keyboard key for adding a link.

Verified by the main session on a clean checkout of 17a04a0: typecheck 0 errors; unit tests 214 shared, 268 app, 381 worker; Playwright 262 passed, 0 failed, 125 visual screenshot tests skipped by default; `pnpm audit --prod`: no known vulnerabilities. SvelteKit 3.5.2, Vite 8, TypeScript 6.

## Real-GitHub check of rounds 3 and 4 (2026-12-10)

Driven on the sandbox space (bazl-E/boardapp-sandbox, space SMK) against real GitHub, through the API and the UI.
Seven bugs found and fixed (BUG-10 to BUG-16 in bugs.md); every fix has a test that models GitHub's real behavior.

| area | result |
| --- | --- |
| Reports (history, status, workload, flow, burndown), CSV exports | pass |
| Dashboards (shared, saved in the Project README) | pass |
| Custom fields (select, text), start date | pass |
| Comment reactions, votes, watchers | pass |
| Development panel, create branch | pass |
| Clones link (both items record it) | pass |
| Archive and restore | fixed (BUG-10), then pass |
| Search: `in (...)`, sprint functions, `updatedBy()`, `was`, `changed` | fixed (BUG-11 to 13), then pass |
| Attachments: drop upload, image zoom and download, video play, sound, seek, ZIP of all | time bar fixed (BUG-14), then pass |
| Workflow rules: required comment (server 409 and transition dialog), auto-assign | pass (wording BUG-16) |
| Automation rule: dry run, live label and comment on move | pass |
| Email (log provider): address confirm flow; notification rules saved | pass |
| CSV import: types, status, priority, points, labels, parent | pass ("Resume import" BUG-16) |
| MCP: register, consent, GitHub step, token, 89 tools, space limit, scope refusal, revoke | fixed (BUG-15), then pass |

Not checked on real GitHub: browser push (needs a permission prompt only a person can accept), email delivery
through Resend (needs a key; the log provider works).

Moving items between repositories was checked afterwards with a second private sandbox repo
(bazl-E/boardapp-sandbox-2): linking it from Space settings, Details (new section), then SMK-7 there and back.
Four more fixes (BUG-17 to BUG-20 in bugs.md): the missing Repositories setting, the move that reported a failure
although it worked, slow item opening in two-repository spaces, and network calls in the session tests.

Verified after the fixes (a3bdcbc and dae13cf on main): typecheck 0 errors; unit tests 214 shared, 270 app,
383 worker; Playwright 262 passed, 0 failed, 125 visual screenshot tests skipped by default.

Verified after the repository fixes (00fecf4): typecheck 0 errors; unit tests 214 shared, 270 app, 390 worker;
Playwright 263 passed, 0 failed, 125 visual skipped.

## Wave 5: the live Jira recon (2026-12-10)

Source: a second recon of Jira (198 features) in /Users/bazie/Downloads/Books/screen_shot/replica, checked row by row
against the code in replica/live-recon-gap.md. Before wave 5: 86 done. Built in wave 5: the 101 partly or not built rows
plus the 5 the owner approved after discussion (item popup layout, work log and time tracking, bulk merge, onboarding
cards); with field history for Project fields and a motion pass on top. Skipped: 6 (restrict to roles, Atlassian AI,
integrations, brand assets, paid space archive, and the cross-space fields table by owner decision). Open questions: none.

Built in parallel worktrees by batch (reports in replica/wave5/): A board, B item view, C editor and create dialog,
D list, backlog, sprints and bulk, E navigation, search, filters and motion, F settings, workflow diagram and Summary,
G work log, popup layout, field history, H bulk merge and onboarding, then motion and polish.

Known limits (details in the batch reports): insert between cards only without swimlanes; History shows Project field
changes made through the app or MCP, not edits on github.com; the list cannot show watchers, votes or link counts
(one extra GitHub call per row); Worked on covers assigned or created items; advanced filter rules on custom fields
always combine with AND; work item print and export is Markdown, CSV and JSON; changes made directly on github.com
notify only after the next check while anyone has the space open (poll mode) or through the Automation person's
session (webhook mode), five notifying events per check (replica/github-notify.md).

Verified on main (008149a): typecheck 0 errors; unit tests 286 shared, 476 app, 449 worker; Playwright 393 passed,
0 failed, 125 visual screenshot tests skipped by default. Checked on real GitHub (sandbox): repositories linking and
moving items between repos, Summary tab, work log and time fields. The other wave 5 features were tested against the
mock API only.
