-- 0017_github_notify.sql: notifications for changes made directly on github.com.
--
-- The changes poll (poll mode) and GitHub webhooks (webhook mode) read the changed issues' timelines and turn
-- assignments, labels, closes and reopens, title renames, comments and Project status changes into notifications
-- (worker/src/github-notify.ts). Changes the app or MCP made itself already notified, so they are skipped by
-- matching the app's own writes (app_writes). A GitHub event notifies at most once: whoever inserts its node id
-- into github_events_seen first sends it, so several open tabs polling at once never notify twice.

-- Space toggle ("Notify about changes made on github.com", space settings) and personal toggle ("Changes made on
-- github.com", notification settings). Both on by default.
alter table space_notification_rules add column github_changes integer not null default 1 check (github_changes in (0, 1));
alter table notification_prefs add column github_changes integer not null default 1 check (github_changes in (0, 1));

-- Per space: timeline events before `watermark` (minus a small overlap) are done. `pending` holds issue ids that a
-- check could not finish (caps), so the next check reads them again even when they did not change since.
create table github_sync_state (
  space_id    text primary key references spaces (id) on delete cascade,
  watermark   text not null,
  pending     text not null default '[]',   -- JSON array of issue node ids, at most 50
  updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- GitHub timeline event node ids already handled (notified or skipped). The primary key decides who sends.
create table github_events_seen (
  event_id    text primary key check (length(event_id) between 1 and 200),
  space_id    text not null,
  outcome     text not null check (outcome in ('notified', 'skipped')),
  at          text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create index github_events_seen_at on github_events_seen (at);

-- Writes the app and MCP made (who, which issue, what kind, when), so the timeline reader can tell them apart from
-- github.com edits. kind: assign, label, state (status, close, reopen), title, comment, or * (anything).
create table app_writes (
  id             integer primary key autoincrement,
  issue_node_id  text not null check (length(issue_node_id) between 1 and 100),
  actor_login    text not null check (length(actor_login) between 1 and 39),
  kind           text not null check (kind in ('assign', 'label', 'state', 'title', 'comment', '*')),
  at             text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create index app_writes_issue on app_writes (issue_node_id, at);
create index app_writes_at on app_writes (at);
