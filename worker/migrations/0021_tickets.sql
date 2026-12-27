-- Customer tickets (optional, off unless TICKETS=on; handlers/tickets.ts). One form per space. A ticket goes with its
-- space, and 180 days after it was closed (the daily cleanup).
create table ticket_forms (
  space_id text primary key references spaces(id) on delete cascade,
  public_id text not null unique,
  name text not null,
  intro text not null default '',
  open integer not null default 0
);
create table tickets (
  id text primary key,
  space_id text not null references spaces(id) on delete cascade,
  -- sha256 of the customer's private link token; the token itself is never stored.
  token_hash text not null unique,
  subject text not null,
  customer_name text,
  customer_email text,
  state text not null default 'open' check (state in ('open', 'closed')),
  issue_node_id text,
  waiting integer not null default 1,
  created_at text not null,
  updated_at text not null,
  closed_at text
);
create index tickets_list on tickets(space_id, state, updated_at desc, id);
create index tickets_recent on tickets(space_id, created_at);
create index tickets_closed on tickets(closed_at);
create table ticket_messages (
  id text primary key,
  ticket_id text not null references tickets(id) on delete cascade,
  sender text not null check (sender in ('customer', 'team')),
  -- GitHub login of the team member; blanked when they delete their account.
  login text,
  text text not null,
  at text not null
);
create index ticket_messages_by on ticket_messages(ticket_id, at);
