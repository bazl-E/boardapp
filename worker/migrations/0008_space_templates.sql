-- 0008_space_templates.sql: custom space templates (PLATFORM round 4).
--
-- A person's saved space setups (statuses, workflow, board, fields, priorities, work type levels; automation off),
-- offered when they create a space. Personal: only the owner sees and uses them. Built-in templates live in code.

create table space_templates (
  id           text primary key,
  user_id      text not null references users (id) on delete cascade,
  name         text not null check (length(name) between 1 and 80),
  description  text check (description is null or length(description) <= 300),
  body         text not null check (length(body) <= 60000),   -- JSON, shared/src/templates.ts TemplateBody
  created_at   text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  unique (user_id, name)
);
