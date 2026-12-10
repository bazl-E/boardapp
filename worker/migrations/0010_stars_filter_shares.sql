-- 0010_stars_filter_shares.sql: starred spaces and items, saved filter descriptions and sharing (wave 5, batch E).
--
-- Stars are per person: the Starred menu in the top bar and the star buttons on spaces and items. `item_key` and
-- `title` are a copy of what the person saw when starring, so the menu shows without a GitHub call; they are the
-- person's own data and never shown to anyone else.
create table stars (
  user_id     text not null references users (id) on delete cascade,
  kind        text not null check (kind in ('space', 'item')),
  target_id   text not null check (length(target_id) between 1 and 100),
  space_id    text not null references spaces (id) on delete cascade,
  item_key    text check (item_key is null or length(item_key) <= 60),
  title       text check (title is null or length(title) <= 300),
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  primary key (user_id, kind, target_id)
);

-- A saved filter's description (shown on the filters page and in the save dialog).
alter table saved_filters add column description text check (description is null or length(description) <= 500);

-- People a saved filter is shared with, by GitHub login. `can_edit` = 1: an editor may change its name, description
-- and query; 0: a viewer may only run it. Only the owner shares, stars or deletes it.
create table saved_filter_shares (
  filter_id   text not null references saved_filters (id) on delete cascade,
  login       text not null collate nocase check (length(login) between 1 and 39),
  can_edit    integer not null default 0 check (can_edit in (0, 1)),
  primary key (filter_id, login)
);
create index saved_filter_shares_login on saved_filter_shares (login);
