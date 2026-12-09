-- 0005_email.sql: email notifications (PLATFORM round 4).
--
-- GitHub does not give us people's email addresses (no user:email scope), so each person types the address
-- they want to use, and nothing is sent to it until they open the confirmation link we mail there.

create table email_settings (
  user_id          text primary key references users (id) on delete cascade,
  address          text check (address is null or length(address) <= 254),
  verified_at      text,                         -- set by the confirmation link; null = never send
  confirm_sent_at  text,                         -- last confirmation mail (one every 10 minutes at most)
  enabled          integer not null default 1 check (enabled in (0, 1)),
  events           text not null default '["assigned","mentioned","status_changed"]',  -- JSON array, validated in the Worker
  digest           integer not null default 0 check (digest in (0, 1)),
  digest_hour      integer not null default 8 check (digest_hour between 0 and 23),
  time_zone        text not null default 'UTC',
  last_digest_at   text,
  updated_at       text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Every message we tried to send (rate limits and the dev mail catcher). Bodies are kept only for the `log`
-- provider (development); with Resend only the subject and outcome stay. The daily cron drops rows after 30 days.
create table email_messages (
  id          text primary key,
  user_id     text references users (id) on delete cascade,
  to_addr     text not null,
  kind        text not null,                     -- immediate, digest, filter, confirm
  subject     text not null,
  text_body   text,
  html_body   text,
  provider    text not null,
  status      text not null check (status in ('sent', 'failed')),
  created_at  text not null
);
create index email_messages_user_created on email_messages (user_id, created_at);
create index email_messages_created on email_messages (created_at);

-- Filter email subscriptions: a personal saved filter mailed daily or weekly at an hour in the subscriber's
-- time zone. The hourly cron runs the filter with the subscriber's own GitHub session (never anyone else's).
create table filter_subscriptions (
  id            text primary key,
  user_id       text not null references users (id) on delete cascade,
  filter_id     text not null references saved_filters (id) on delete cascade,
  frequency     text not null check (frequency in ('daily', 'weekly')),
  hour          integer not null check (hour between 0 and 23),
  weekday       integer check (weekday is null or weekday between 0 and 6),
  time_zone     text not null default 'UTC',
  last_sent_at  text,
  last_error    text,
  created_at    text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create index filter_subscriptions_user on filter_subscriptions (user_id);
