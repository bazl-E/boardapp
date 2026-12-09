-- 0002_repo_sync.sql
--
-- Linking a repo to a GitHub Project does not add its issues, and issues created later on
-- github.com are not added either. The Worker imports them into the Project (import.ts) and
-- remembers, per space and repo, when the last complete import started, so the next one only
-- asks GitHub for issues updated since then. Rebuildable: deleting a row just re-runs the
-- first import (open issues plus the last 30 days), which skips issues already in the Project.

create table repo_sync (
  space_id        text not null references spaces (id) on delete cascade,
  repo_node_id    text not null,
  last_import_at  text,                          -- ISO 8601 UTC; null until the first import finished
  primary key (space_id, repo_node_id)
);
