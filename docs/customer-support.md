# Customer support: tickets, crash reports, chat

What boardapp does for the people who use your product and have no GitHub account. Tickets have a small first version.
Crash reports and chat are a plan: nothing of them is built.

All of it is opt-in for whoever deploys boardapp, off by default, and off on the hosted copy. The data belongs to the
deployer's customers, so it stays in the deployer's own D1 database.

## Rules every part follows

1. **Off means absent.** Without the setting, the routes answer 404 and the app shows nothing.
2. **Nothing goes to GitHub by itself.** A repository may be public. A team member decides what an issue says.
3. **Nothing about GitHub goes to customers.** No issue, repository, space or login; not the status of an issue either.
4. **Write access to read.** A public Project can be read by everyone on GitHub, so reading customers' text needs
   permission to change the space.
5. **One customer, one key.** A random 256-bit token per ticket, stored as a hash, sent in request bodies and kept after
   the `#` of the address, so it does not reach server logs.
6. **Customer text is text.** Shown as written, no markdown, no HTML, no links. Not available to AI assistants (MCP):
   it is written by strangers and could carry instructions.
7. **Limits in the database** for what one form or ticket can hold, checked in the same statement as the insert.
8. **An end date.** Everything is deleted some time after it is finished with.

## Tickets: the first version

Setup and behaviour: [self-hosting guide, Customer tickets](../site/help/self-hosting.html#tickets).
Code: `shared/src/tickets.ts` (contract and limits), `worker/src/handlers/tickets.ts`, `worker/migrations/0021_tickets.sql`,
`app/src/routes/support`, `app/src/routes/s/[key]/tickets`.

An issue is linked by a person, so a new ticket has none at first; the list "Needs an issue" shows those. Making the
issue automatically would need someone's stored GitHub token and would copy strangers' text into the repository.
Closing a ticket without an issue is allowed: a question that needs no work should not have to become an issue.

Left out on purpose, in the order they seem worth adding:

| Next | What it needs |
| --- | --- |
| Tell the team about a new ticket | A notification kind for tickets, sent only to people who can change the space at that moment |
| Tell the customer about an answer by email | Confirm the address first, otherwise the form can be used to send mail to strangers. The mail says that there is an answer, not what it is |
| Turnstile on the form | A site key and secret of the deployer; the page policy must then allow Cloudflare's script on `/support/*` only |
| Tickets shown on the linked issue | A count on the item page, for people who can change the space |
| Attachments | R2, type and size limits, downloads only (never shown inline), the same end date |

## Crash reports (plan)

**Goal:** an app sends a crash, equal crashes are grouped, and a team member turns a group into an issue.

- **Sending:** `POST /api/support/crashes/<key>` with a small JSON body: app version, platform, error type, message and
  stack frames, 64 KB at most. The key is per space and is public by nature, because it ships inside an app. It can
  only add reports, never read them, and an admin can replace it.
- **No SDK at first:** a documented request and one short example. A library per platform is a project of its own.
- **Grouping:** a hash of the error type and the top frames of the app's own code, with line numbers and addresses
  removed. A group keeps counts per version and day, and only its newest 20 reports.
- **Storage:** a D1 row per report does not survive a bad release, since the free plan allows 100,000 row writes a day.
  Count in a Durable Object per space, write the counts every minute, and stop storing samples of a group past its 20.
- **Personal data:** messages and stack traces often hold names, paths and tokens. Accept named fields only, drop the
  rest, mask email addresses and long digit or key-like strings before storing, and keep samples 30 days.
- **Issues:** the same rule as tickets: a person creates it, sees the text first, and the group keeps the link. A crash
  in a newer version after the issue closed marks the group "came back"; it does not reopen the issue.
- **Not planned:** symbol files and source maps in the first version (large, and they need R2), performance data,
  session recording.

**Before building:** at least one team that would send real crashes, to check grouping against.

## Chat (plan)

**Goal:** the ticket conversation, live, on the customer's own site.

- **A chat is a ticket** with faster updates: the same tables, token, limits and end date, so there is one place to
  answer and one place to link the issue.
- **Live updates:** a Durable Object per ticket with WebSocket hibernation. It says only "something changed"; both
  sides then read the ticket through the routes that already check access. The token goes in the first message, not in
  the address.
- **On another site:** a small script that opens `/support/...` in an iframe. boardapp refuses to be framed today
  (`frame-ancestors 'none'`), and that has to stay for every other page: only the chat page may be framed, and only by
  sites an admin listed. The page must not use the boardapp session.
- **Nobody there:** show the hours the team set, and say that the answer comes on the private page. No automatic
  answers that look like a person.
- **Abuse:** a chat invites more messages than a form. Turnstile before the first message, and the limits of tickets.

**Before building:** team notifications for tickets. A live chat that nobody hears about is worse than a form.
