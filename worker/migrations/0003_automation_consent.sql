-- 0003_automation_consent.sql
--
-- Webhook automation (pull request rules from webhooks, smart commits) has no signed-in user, so it
-- acts with ONE person's GitHub account, and only after that person agreed on the Automation screen.
-- This row is the authority: the space config only shows who agreed (anyone with write access to the
-- Project could edit the README, so the config alone is never trusted for this).

create table automation_consent (
  space_id      text primary key references spaces (id) on delete cascade,
  user_id       text not null references users (id) on delete cascade,
  login         text not null,
  consented_at  text not null                    -- ISO 8601 UTC
);

-- What automation did or skipped, shown on the Automation screen. The Worker keeps the newest 50 per
-- space and the daily cron drops entries older than 30 days.
create table automation_log (
  id        integer primary key autoincrement,
  space_id  text not null references spaces (id) on delete cascade,
  at        text not null,                       -- ISO 8601 UTC
  event     text not null,                       -- e.g. "PR #12 merged", "commit abc1234"
  outcome   text not null check (outcome in ('done', 'skipped')),
  detail    text not null
);
create index automation_log_space on automation_log (space_id, id);
