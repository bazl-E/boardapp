# Notifications for changes made on github.com

Branch `oss-ghnotify`. Before this, only changes made through the app or MCP notified anyone; edits on github.com
showed on the board but stayed quiet.

## How it works

- **Detection** (`worker/src/github-notify.ts`). `GET /spaces/:sid/changes` (poll mode) hands its changed issue ids to
  a check that runs after the response (`ctx.waitUntil`), with the polling person's token. In webhook mode, `issues`,
  `issue_comment` and `projects_v2_item` deliveries run the same check with the Automation person's session; without
  one the issues are kept as pending for a later check.
- **One GraphQL call** (`GithubTimeline` in `gql-docs.ts`, validated against the schema fixture like every document)
  reads up to 20 issues: facts (number, title, author, assignees, repo, Project membership) and their timeline since
  the space's watermark minus 5 minutes: assigned, unassigned, labeled, unlabeled, closed, reopened, renamed title,
  comments (and @mentions) and `ProjectV2ItemStatusChangedEvent` for the space's own Project.
- **Exactly once.** Each event's node id is inserted into `github_events_seen` with insert or ignore just before it is
  sent; only the request whose insert went through sends it. Two tabs polling at once, a poll and a webhook, or an
  overlapping later poll never send twice.
- **App and MCP changes are skipped.** Before a route that changes assignees, labels, title, state, status or comments
  runs (app and MCP share `registerRoutes`), it records `(issue, actor, kind, time)` in `app_writes`; creates record
  after the answer, automation (rules, PR rules, smart commits) records too, and space-wide changes (status remaps,
  sprint completion, merges) record `space:<sid>`. A timeline event with the same actor, item and kind within 3
  minutes is skipped. GitHub's own Project workflows (`wasAutomated`, `github-project-automation[bot]`) are skipped.
- **Delivery** goes through the existing `notify()`: space rules, personal prefs, folding, access checks, push and
  email. The actor shown is the GitHub user. Closes and reopens are `status_changed`; labels and renames use two new
  kinds, `labeled` and `renamed` (on by default, listed in notification settings). Comments give "mentioned" to the
  people named and "commented" to the rest, as in the app.
- **Toggles.** Space settings, Notifications: "Notify about changes made on github.com" (admins, on by default, column
  `github_changes` of `space_notification_rules`, in `GET/PUT /spaces/:sid/notification-rules`; a PUT without it
  keeps it). Notification settings: "Changes made on github.com" (on by default, `notification_prefs.github_changes`,
  `NotificationPrefs.githubChanges`). MCP: new tools `get_notification_rules`, `set_notification_rules` (admin scope,
  `rules` and `githubChanges` each optional), `get_notification_prefs`, `set_notification_prefs`.
- **D1** (migration 0017): the two toggle columns, `github_sync_state` (watermark and pending issues per space),
  `github_events_seen`, `app_writes`, and a rebuild of `notifications` so its kind check accepts the new kinds. The
  daily cleanup drops handled ids after 7 days and app writes after 1 day.

## Limits

- Poll mode notifies only while someone has the space open (the poll runs every 30 seconds in a visible tab). Changes made while nobody had
  the space open are not notified later.
- Webhook mode needs the Automation person's live session to read timelines; otherwise issues wait as pending.
- Per check: 20 issues, 5 notifying events, 40 events handled, 25 outgoing requests (access checks, pushes, emails);
  the rest continues on the next check (the watermark stops at the first unsent event). Only the first 25 timeline
  events per issue since the watermark are read per check.
- An app write and a github.com edit by the same person on the same item and kind within 3 minutes count as one
  (the github.com one stays quiet).
- People who saved notification settings before this keep their event list, so `labeled` and `renamed` stay off for
  them until they tick them. Priority, sprint, points and other Project field edits on github.com have no timeline
  events and still do not notify.
- An issue in two spaces notifies through the first space that reads the event.

## Tests

- `pnpm -r typecheck`: 0 errors.
- `pnpm test`: shared 287, app 480, worker 472 (15 new in `worker/test/github-notify.test.ts`: every event kind,
  exactly once with two concurrent checks, skipping app writes and space-wide writes, recording before the write,
  both toggles, caps and the shared budget, the changes poll, webhooks with and without the Automation person, and
  the rules routes round trip), all passed.
- Playwright `e2e/github-notify.spec.ts`: 3 passed (inbox after a simulated github.com edit, space toggle, personal
  toggle). Whole suite: 397 passed, 125 visual skipped, 1 failed: `settings-wave5.spec.ts` W5F-K1, which passed twice
  when run alone (it takes about 29.7 s of its 30 s timeout).
