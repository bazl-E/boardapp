-- 0007_notification_rules.sql: per-space notification rules (PLATFORM round 4).
--
-- For each event, the extra recipients a space admin chose (assignee, reporter, watchers, space admins, named
-- people). Kept here rather than in the Project README so sending a notification needs no extra GitHub read, and
-- so only a space admin (checked with GitHub when saving) can change them. Personal preferences still apply.

create table space_notification_rules (
  space_id    text primary key references spaces (id) on delete cascade,
  rules       text not null default '{}',        -- JSON: { [event]: { assignee, reporter, watchers, admins, users[] } }
  admins      text not null default '[]',        -- JSON: admin logins when last saved
  updated_by  text,
  updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
