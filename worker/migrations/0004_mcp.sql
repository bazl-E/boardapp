-- MCP connected apps (replica/mcp.md). One row per OAuth grant given to an AI client.
-- The grant has its OWN GitHub token (separate GitHub authorization during consent), AES-256-GCM encrypted.
create table if not exists mcp_grants (
  id text primary key,                 -- our id (random UUID), also in the OAuth grant's props
  oauth_grant_id text,                 -- the OAuth provider's grant id (KV), for revoking its tokens
  user_id text not null references users(id) on delete cascade,
  client_id text not null,
  client_name text not null,
  redirect_uri text not null,
  scopes text not null,                -- comma separated: read,write,admin
  spaces text,                         -- comma separated space ids; null = every space
  token_ciphertext text not null,
  refresh_ciphertext text,
  token_expires_at text,
  github_scopes text not null default '',
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at text,
  revoked_at text
);
create index if not exists mcp_grants_user on mcp_grants(user_id);
create index if not exists mcp_grants_oauth on mcp_grants(oauth_grant_id);

create table if not exists mcp_audit (
  id integer primary key autoincrement,
  grant_id text not null,
  user_id text not null,
  tool text not null,
  summary text not null,               -- short, our own words; never secrets or file contents
  result text not null,                -- 'ok' or an error code
  at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
create index if not exists mcp_audit_grant on mcp_audit(grant_id, at);
create index if not exists mcp_audit_user on mcp_audit(user_id, at);
create index if not exists mcp_audit_at on mcp_audit(at);
