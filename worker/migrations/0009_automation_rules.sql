-- Automation rules per space (PLATFORM round 4): "when <event> if <query> then <actions>".
-- The rules themselves (JSON, validated by shared/src/automationRules.ts); runs are written to automation_log.
create table if not exists automation_rules (
  space_id text primary key references spaces(id) on delete cascade,
  rules text not null default '[]',
  updated_by text,
  updated_at text
);
