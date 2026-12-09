# GitHub API notes (for the architecture step)

Checked 2026-12-09 against docs.github.com and the GitHub changelog. D = docs.github.com/en, CL = github.blog/changelog.
Items marked UNVERIFIED were not confirmed from a doc page.

| # | Capability | Supported | API | Limits | Source |
|---|---|---|---|---|---|
| 1 | Project setup and custom fields | Yes | `createProjectV2`, `linkProjectV2ToRepository`, `createProjectV2Field` (single select, number, date, text, iteration with `iterationConfiguration`), `updateProjectV2Field` | Updating options or iterations **replaces the whole list**. Always resend existing option `id`s or every item's value for that option is cleared. Colors: BLUE, GRAY, GREEN, ORANGE, PINK, PURPLE, RED, YELLOW. Max 50 fields per project. Option order follows array order: UNVERIFIED | D/graphql/reference/projects, D/rest/projects/fields |
| 2 | Item values, ordering, views | Yes | `updateProjectV2ItemFieldValue`, `clearProjectV2ItemFieldValue`, `updateProjectV2ItemPosition(afterId)`, `archiveProjectV2Item`, `addProjectV2ItemById`, `createProjectV2View` | One value per call. 50,000 items per project. Board column field for GitHub's own view only settable at view creation (REST `vertical_group_by`); irrelevant for our own UI | D/rest/projects/items, D/rest/projects/views |
| 3 | Project webhooks | Org projects only | `projects_v2`, `projects_v2_item` | Personal-account projects send **no webhooks**: poll them | D/webhooks/webhook-events-and-payloads |
| 4 | Auth for Projects | Partial | OAuth app scopes `read:project` / `project`. GitHub App: org "Projects" permission only | `/users/{u}/projectsV2` does **not** work with GitHub App tokens or fine-grained PATs. Personal boards need an **OAuth app** (plus `repo` scope to write issues) | D/rest/projects/projects |
| 5 | Issue types | Yes, personal repos too (GA 2026-11-11) | REST issue `type`; GraphQL `updateIssueIssueType` | Up to 25 types. Needs push access or the type is silently dropped. Managing types on personal accounts: UNVERIFIED | D/rest/issues/issues, CL 2026-11-11 |
| 6 | Sub-issues (epic > story > sub-task) | Yes | REST `.../issues/{n}/sub_issues`, `.../sub_issues/priority`; GraphQL `addSubIssue`, `removeSubIssue`, `reprioritizeSubIssue` | 100 children per parent, 8 levels | D/rest/issues/sub-issues |
| 7 | Dependencies (blocks / blocked by) | Yes, GA 2025-08-21 | REST `.../dependencies/blocked_by`, `.../dependencies/blocking`; GraphQL `addBlockedBy`, `removeBlockedBy` | 50 per relationship type. Webhook `issue_dependencies` | D/rest/issues/issue-dependencies |
| 8 | Attachments | **No public upload API** | Workaround: commit the file via `PUT /repos/{o}/{r}/contents/{path}` and link it | 10 MB per image. Rendering in private repos: UNVERIFIED | D/rest/repos/contents |
| 9 | History of status changes | Partial | GraphQL `timelineItems`: `PROJECT_V2_ITEM_STATUS_CHANGED_EVENT`, `ADDED_TO_PROJECT_V2_EVENT` | Status only; other custom field changes are not in the timeline | D/graphql/reference/issues |
| 10 | Resolution / close reason | Yes | `state_reason` = completed, not_planned, duplicate (+ `duplicate_issue_id`) | Only applied when `state` changes | D/rest/issues/issues |
| 11 | Rate limits | n/a | n/a | REST 5,000/h per user; GraphQL 5,000 points/h; 100 concurrent; **80 content-creating requests/min and 500/h**; GraphQL page size max 100, 10 s timeout | D/rest/using-the-rest-api/rate-limits-for-the-rest-api |
| 12 | Browser access | Partial | REST and GraphQL allow CORS with a token | OAuth token exchange has no CORS and needs the client secret even with PKCE, so sign-in must go through our Go backend. From 2027-01-05 new apps get expiring tokens (8 h, refresh 6 months); refresh also needs the secret | D/rest/using-the-rest-api/using-cors-and-jsonp-to-make-cross-origin-requests |
| 13 | Filter by custom field | Project items yes, issue search no | GraphQL `ProjectV2.items(query:)`, REST `.../projectsV2/{n}/items?q=` | Issue search only has `project:N` / `no:project` | D/rest/projects/items |
| 14 | Versions / releases | Yes (milestones) | `POST/PATCH/DELETE /repos/{o}/{r}/milestones` | Per repository. Setting a milestone on an issue needs push access | D/rest/issues/milestones |

## Design consequences

1. **Login: GitHub OAuth app** (not a GitHub App), handled by the Go backend, scopes `repo` + `project` (+ `read:org`, `user:email`). Works for personal and org repos.
2. **Live updates:** org-owned projects get webhooks (instant). Personal-account projects: changes made in our app are broadcast instantly by our backend; changes made directly on github.com are picked up by polling (about every 30 s, using conditional requests).
3. **Status/priority option edits** must always resend existing option ids. Wrap this in one backend function with tests.
4. **Attachments:** commit to the repo on a dedicated branch (e.g. `attachments`), or drop from v1.
5. **Bulk edits** must be throttled to stay under 80 content-creating requests a minute.
6. **Newer native features to evaluate** (UNVERIFIED GA dates): issue fields (custom fields on issues, personal accounts since 2026-11-11, up to 25) and `setIssueStatus` (public preview). These could hold priority/estimate natively instead of Projects fields.
