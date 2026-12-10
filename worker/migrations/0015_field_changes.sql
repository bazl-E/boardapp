-- 0015_field_changes.sql: History of Project field changes (wave 5, batch G).
--
-- GitHub's issue timeline records status changes but not priority, story points, sprint, due date, start date,
-- estimate or custom field changes. The app records the ones it makes itself (from the app and from MCP), so the
-- item's History tab can show them. Values are kept as people read them at the time of the change (an option or
-- sprint name, a number, a date), so a later rename or delete does not lose them. Changes made on github.com are
-- not seen. Rows are read only together with the item, by someone who can open the item in the space.
create table field_changes (
  id             integer primary key autoincrement,
  space_id       text not null references spaces (id) on delete cascade,
  issue_node_id  text not null check (length(issue_node_id) between 1 and 100),
  field          text not null check (length(field) between 1 and 100),
  old_value      text check (old_value is null or length(old_value) <= 300),
  new_value      text check (new_value is null or length(new_value) <= 300),
  actor_login    text not null check (length(actor_login) between 1 and 39),
  actor_avatar   text check (actor_avatar is null or length(actor_avatar) <= 500),
  at             text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create index field_changes_issue on field_changes (space_id, issue_node_id, at);
