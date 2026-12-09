-- 0006_dashboards.sql: private dashboards (BOARD/REPORTS round 4).
--
-- One person's own dashboards per space (Reports tab, Dashboards). Shared dashboards live in the space config
-- (the Project README block); these never leave the person's account. `body` is the Dashboard JSON
-- (name and widgets), validated by the Worker against the shared schema before it is written.

create table dashboards (
  id          text not null check (length(id) between 1 and 40),
  user_id     text not null references users (id) on delete cascade,
  space_id    text not null references spaces (id) on delete cascade,
  body        text not null check (length(body) <= 60000),
  updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (user_id, space_id, id)
);
