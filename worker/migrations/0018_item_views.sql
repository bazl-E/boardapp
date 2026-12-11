-- 0018_item_views.sql: per-person view history for the lastViewed search field and workItemHistory().
--
-- GitHub does not record who opened which issue and when, so the app writes it itself: an item view refreshes
-- the person's row for that item at most once a minute (the presence heartbeat). Each person's rows are their
-- own, are only read for their own searches, and the daily cleanup drops rows older than 90 days.
create table item_views (
  user_id       text not null references users (id) on delete cascade,
  issue_node_id text not null check (length(issue_node_id) between 1 and 100),
  viewed_at     text not null,
  primary key (user_id, issue_node_id)
);
create index item_views_viewed_at on item_views (viewed_at);
