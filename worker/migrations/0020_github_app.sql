-- Which GitHub app gave a token: the OAuth app (every repository the person can reach) or the optional GitHub App
-- (only the repositories picked when it was installed). Tokens are refreshed and withdrawn with the app that gave them.
alter table sessions add column via text not null default 'oauth' check (via in ('oauth', 'app'));
alter table mcp_grants add column via text not null default 'oauth' check (via in ('oauth', 'app'));
