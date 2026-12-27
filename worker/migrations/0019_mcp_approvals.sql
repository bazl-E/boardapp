-- MCP: approval for each exact deletion or removal (worker/src/mcp/approvals.ts).

-- Where the person approves: 'browser' (a boardapp page, signed in) or 'chat' (the assistant repeats a one-time code).
alter table mcp_grants add column approvals text not null default 'browser' check (approvals in ('browser', 'chat'));
-- The client said at `initialize` that it can open a link for the person (MCP URL elicitation).
alter table mcp_grants add column url_elicitation integer not null default 0 check (url_elicitation in (0, 1));

create table mcp_approvals (
  id           text primary key,             -- random; the one-time code and the approval page's address
  grant_id     text not null references mcp_grants (id) on delete cascade,
  user_id      text not null references users (id) on delete cascade,
  tool         text not null,
  args_hash    text not null,                -- sha256 of the exact arguments
  details      text not null check (length(details) <= 200000),  -- JSON lines shown to the person
  created_at   text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at   text not null,
  approved_at  text,                         -- approved on the page
  declined_at  text,
  used_at      text,
  last_step    integer not null default -1   -- a change made in several calls (merge steps) uses each step once
);
create index mcp_approvals_match on mcp_approvals (grant_id, tool, args_hash);
create index mcp_approvals_user on mcp_approvals (user_id);
create index mcp_approvals_expires on mcp_approvals (expires_at);
