-- 0001_init.sql (Cloudflare D1, SQLite dialect)
--
-- Work data (issues, statuses, sprints, priorities, comments, labels) lives in GitHub,
-- never here. This database only holds what GitHub cannot: sessions, push subscriptions,
-- notification state, watchers, personal saved filters, and indexes that route webhooks.
-- Everything in `spaces` and `space_repos` can be rebuilt from GitHub.
--
-- Conventions
--   ids: UUID text made in the Worker with crypto.randomUUID()
--   times: ISO 8601 UTC text, e.g. 2026-12-09T10:15:00.000Z
--   booleans: integer 0/1 with a check
--   D1 enforces foreign keys; every reference has an explicit on delete rule.
--
-- Access rule: data-layer checks, not row level security (SQLite has none).
--   1. Every query on a user-owned table filters by the session's user_id.
--   2. GitHub data is always read and written with the signed-in user's own token,
--      so GitHub's permissions decide what each person can see or change.
--   3. The Worker never uses one user's token on another user's behalf.

pragma foreign_keys = on;

create table users (
  id          text primary key,
  github_id   integer not null unique,
  login       text not null,
  name        text,
  avatar_url  text,
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create index users_login on users (login);

-- One row per signed-in browser. The cookie holds a random secret; only its SHA-256
-- is stored here, so a database leak cannot be replayed as a session.
create table sessions (
  id                  text primary key,          -- sha256(cookie secret), hex
  user_id             text not null references users (id) on delete cascade,
  token_ciphertext    text not null,             -- GitHub access token, AES-256-GCM (SESSION_KEY)
  refresh_ciphertext  text,                      -- only when GitHub issues expiring tokens
  token_expires_at    text,
  scopes              text not null,             -- as granted, e.g. "project,read:org,repo"
  user_agent          text,
  created_at          text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at        text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),  -- updated at most hourly
  expires_at          text not null,             -- 30 days, sliding
  revoked_at          text
);
create index sessions_user on sessions (user_id);
create index sessions_expires on sessions (expires_at);

-- A space is one GitHub Project (v2) plus the repos linked to it. Source of truth is the
-- Project and its config block; this row is a lookup for routing and listing.
create table spaces (
  id               text primary key,
  project_node_id  text not null unique,         -- GitHub ProjectV2 node id
  owner_login      text not null,
  owner_type       text not null check (owner_type in ('User', 'Organization')),
  project_number   integer not null,
  key              text not null check (length(key) between 2 and 10),
  sync_mode        text not null default 'poll' check (sync_mode in ('poll', 'webhook')),
  created_by       text references users (id) on delete set null,
  created_at       text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unique (owner_login, project_number)
);
create index spaces_created_by on spaces (created_by);

create table space_repos (
  space_id        text not null references spaces (id) on delete cascade,
  repo_node_id    text not null,
  repo_full_name  text not null,                 -- owner/name, used to route repo webhooks
  webhook_id      integer,                       -- GitHub hook id when we registered one
  created_at      text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (space_id, repo_node_id)
);
create index space_repos_full_name on space_repos (repo_full_name);

create table push_subscriptions (
  id               text primary key,
  user_id          text not null references users (id) on delete cascade,
  endpoint         text not null unique,
  p256dh           text not null,
  auth             text not null,
  device_label     text,
  failure_count    integer not null default 0 check (failure_count >= 0),
  last_success_at  text,
  created_at       text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create index push_subscriptions_user on push_subscriptions (user_id);

create table notification_prefs (
  user_id        text primary key references users (id) on delete cascade,
  push_enabled   integer not null default 1 check (push_enabled in (0, 1)),
  events         text not null default '["assigned","status_changed","commented","mentioned","sprint_started"]',  -- JSON array, validated in the Worker
  muted_spaces   text not null default '[]',     -- JSON array of space ids
  only_my_items  integer not null default 0 check (only_my_items in (0, 1)),
  created_at     text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- GitHub has no API to subscribe someone to an issue, so watching lives here.
create table watches (
  user_id        text not null references users (id) on delete cascade,
  space_id       text not null references spaces (id) on delete cascade,
  issue_node_id  text not null,
  created_at     text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (user_id, issue_node_id)
);
create index watches_issue on watches (issue_node_id);
create index watches_space on watches (space_id);

create table notifications (
  id             text primary key,
  user_id        text not null references users (id) on delete cascade,
  space_id       text references spaces (id) on delete cascade,
  issue_node_id  text not null,
  issue_key      text not null,                  -- e.g. APP-123, for display
  kind           text not null check (kind in (
                   'assigned', 'unassigned', 'status_changed', 'priority_changed',
                   'sprint_changed', 'commented', 'mentioned', 'created',
                   'sprint_started', 'sprint_completed')),
  actor_login    text not null,
  summary        text not null check (length(summary) <= 300),
  burst_count    integer not null default 1 check (burst_count >= 1),  -- repeats folded into one row
  read_at        text,
  created_at     text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create index notifications_user_created on notifications (user_id, created_at desc);
create index notifications_user_unread on notifications (user_id) where read_at is null;
create index notifications_user_issue on notifications (user_id, issue_node_id, kind, created_at);
create index notifications_space on notifications (space_id);

-- Personal saved filters. Shared filters live in the space's config block in GitHub.
create table saved_filters (
  id          text primary key,
  user_id     text not null references users (id) on delete cascade,
  space_id    text references spaces (id) on delete set null,   -- null = across spaces
  name        text not null check (length(name) between 1 and 120),
  query       text not null check (length(query) <= 4000),
  starred     integer not null default 1 check (starred in (0, 1)),
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unique (user_id, name)
);
create index saved_filters_space on saved_filters (space_id);

-- GitHub can deliver a webhook more than once. Insert-or-ignore on the delivery id
-- makes processing idempotent. Rows older than 7 days are deleted by the daily cron.
create table webhook_deliveries (
  delivery_id  text primary key,                 -- X-GitHub-Delivery header
  event        text not null,
  received_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create index webhook_deliveries_received on webhook_deliveries (received_at);
