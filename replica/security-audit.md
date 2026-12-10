# Security and data-safety audit (before open-sourcing)

Date: 2026-12-10. Branch `oss-sec`. Scope: the whole repo (app/, worker/, shared/, e2e/, replica/) and its full git history (305 commits).
Reads [security.md](security.md) (the controls this builds on), [mcp.md](mcp.md) and [architecture.md](architecture.md).

Goal from the owner: nothing attackable, a person who connects is safe, and no data is ever lost because of this app.

Result: no critical or high finding. 9 medium and 19 low or info findings; every medium and most lows are fixed, each with a test.
What stays open needs an owner decision (end of this file) or a live GitHub check.

## 1. Threat model

### Assets
| asset | where it lives | worst case |
| --- | --- | --- |
| GitHub access and refresh tokens (`repo project read:org read:user user:email`) | D1 `sessions`, `mcp_grants` (AES-256-GCM with `SESSION_KEY`), Worker memory while a request runs | full access to every repo and Project of the person |
| Session cookie | browser (`__Host-session`, HttpOnly, Secure, SameSite=Lax); D1 keeps only its SHA-256 | act as the person in the app |
| MCP grants and tokens | D1 `mcp_grants` (scopes, space allow-list, own GitHub token), provider KV (hashed tokens) | an AI client acts beyond what the person allowed |
| Issue data (titles, bodies, comments, fields, history) | GitHub; the app caches nothing durable but notification rows | read by the wrong person, changed or lost |
| README config block (workflow, boards, sprints meta, covers, automation rules) | GitHub Project README, next to the team's own README text | team text or settings overwritten, settings acting as someone |
| Field option lists (status, priority, custom selects) | GitHub Project fields | GitHub clears every item's value when an option goes |
| Attachments | `boardapp-attachments` branch of the item's repo | served as a page (XSS), lost, read by the wrong person |
| App secrets (`GITHUB_CLIENT_SECRET`, `SESSION_KEY`, `WEBHOOK_SECRET`, VAPID private key, mail keys) | Worker secrets, `.dev.vars` locally (git-ignored) | forge sessions, webhooks, push |
| The owner's private details | the repo and its history | published with the source |

### Actors
- **Signed-in user**: may only reach what their own GitHub token reaches; may try other spaces' ids, other users' D1 rows, oversized or malformed input.
- **Other users of a shared space**: Project writers who are not admins; may try admin settings, or make the admin's automation account act for them.
- **Anonymous visitor**: sign-in routes, webhook, email confirm and unsubscribe, MCP OAuth endpoints, static pages; may try login CSRF, open redirects, floods.
- **Malicious repo content**: issue titles and bodies, comments, labels, commit messages, file names, webhook payloads (signed, but their text is chosen by whoever can push or comment).
- **Malicious MCP client**: registers itself (RFC 7591), chooses redirect URIs and its name, asks for scopes, calls tools with any arguments.
- **Compromised AI assistant** behind a legitimate grant: follows instructions hidden in board content.
- **Someone forking the open-source repo**: reads every committed file and the history; may open pull requests (no GitHub Actions exist yet).

### Entry points
- `GET /api/auth/login`, `GET /api/auth/callback` (also the MCP GitHub callback when the state starts with `mcp.`), `POST /api/auth/logout`, `DELETE /api/me`.
- About 200 JSON routes under `/api` from the shared zod contract (`shared/src/api.ts`, `worker/src/routes.ts`): session plus `X-Boardapp: 1` on every write.
- `POST /api/webhooks/github` (HMAC), `POST /api/email/confirm` and `/api/email/unsubscribe` (signed tokens).
- `GET /api/attachments/:owner/:repo/:n/:file` (proxy) and `POST /api/items/:iid/attachments` (raw or multipart upload).
- `GET /api/spaces/:sid/live` (WebSocket to the `SpaceRoom` Durable Object).
- MCP: `/.well-known/*`, `/oauth/register`, `/oauth/authorize` (consent page), `/oauth/token`, `/mcp`.
- Cron: hourly (digests, filter subscriptions, sprint auto start and complete), daily cleanup.
- The SPA itself (static assets with `_headers`), rendering GitHub HTML and our own Markdown preview.

## 2. What was checked, with evidence

**Auth.** OAuth web flow with state and PKCE S256 in an encrypted, short-lived cookie (`worker/src/handlers/auth.ts`), state compared in constant time, code exchanged server side, `next` resolved against a fixed origin (`safeNext`). New session secret on every sign-in (no fixation); D1 stores only its hash (`session.ts createSession`). Idle 7 days, absolute 30 days, refresh 5 minutes early with the single-use race handled (`loadSessionById`). Logout revokes the row; account delete revokes the GitHub grant (all tokens of the OAuth app, MCP grants included) and cascades rows. Sign-in routes limited to 20 a minute per IP. The MCP callback on `/api/auth/callback` checks its own encrypted cookie, the state, the signed-in person and that the GitHub account matches (`mcp/oauth.ts githubCallback`). Fixed: state cookies were not bound to their purpose (SA-10).

**Authorization.** Every GitHub call uses the caller's token, so GitHub decides read and write. Checked every handler for secondary ids (agent sweep plus manual reading): items, comments, links, fields and options, sprints (iteration ids), attachments (repo of the issue), work log entries (author or admin), covers (item in space), merge targets (`requireProjectItem` on all), filters, dashboards, stars, templates and push subscriptions (all scoped by `user_id`). Fixed: notices could name a space the issue is not in (SA-02); writers could change admin-only settings through the config patch (SA-03).

**Injection and XSS.** Issue and comment HTML is GitHub's `bodyHTML` through DOMPurify (`app/src/lib/item/sanitize.ts`, no style, form or input), smart links and video rewriting insert escaped text only. CSP `script-src 'self'` plus hashes, API `default-src 'none'`. Attachments: generated names, blocked extensions and MIME types, sniffed first bytes (HTML, SVG, XML, scripts refused), served with our own type table, `nosniff` and `attachment` disposition for anything not previewable. The MCP consent page escapes every value and has its own strict CSP. SQL uses bound parameters only; GraphQL values go in variables. Reports and item exports defused formulas; fixed: list and search CSV exports did not (SA-06).

**SSRF and smuggling.** The Worker fetches only GitHub (token endpoint, API), Resend, and push endpoints restricted to known push hosts (`isPushEndpoint`). Fixed: the GitHub client would send the token to any absolute URL handed to it (SA-11), and the proxy accepted `.` and `..` path segments (SA-12). Webhooks: HMAC-SHA-256 over the raw body, constant time, de-duplicated by delivery id.

**MCP.** Scopes checked against the grant row and the token on every call, grant re-read every call (revocation is immediate), refresh token reuse revokes the grant, PKCE S256 required, redirect URIs https or loopback, Origin checked (DNS rebinding), user text wrapped as `untrusted_text`, tokens redacted from every result, per-grant limits (60 a minute, 1,000 a day), audit log. Fixed: list-replacing admin tools removed data without the confirm step (SA-05), and grants limited to chosen spaces had three holes (SA-04, SA-08, SA-09).

**Secrets and personal data.** Searched the working tree and `git log -p --all` for GitHub tokens (all prefixes), private keys, cloud and AI API keys, JWTs, assigned secrets, `.env`/`.dev.vars`/key files ever added, database dumps, and the owner's personal details. No real secret anywhere in history; `wrangler.jsonc` holds only placeholder ids; the only key-like value is the obviously fake test `SESSION_KEY` in `worker/vitest.config.ts`. Found personal data (SA-07, SA-16, SA-17).

**Data safety.** README config writes re-read the README before writing and read it back (REV-07, `updateConfig`), keeping all text outside our block (`encodeConfig`). Status deletes move items first and only after a full scan (REV-02); priority deletes must be named (REV-08). Merge closes merged items as duplicates (reversible), archive is restorable, delete, bulk delete, label delete, sprint delete, field delete and space removal all confirm in the UI. Cron sprint automation acts only as the consenting admin and does one action per run. Fixed: custom field options were removed without being named (SA-01); space removal wrote a stale README copy (SA-14).

**Denial of service and cost.** Rate limits per session and IP, `/batch` capped at 30 REST calls, label ops at 40, MCP body and argument caps, bounded memory limiter. Fixed: unbounded JSON and webhook bodies (SA-13), chunked multipart uploads (SA-28) and a quadratic regex on commit messages (SA-15).

**Dependencies.** `pnpm audit --prod`: no known vulnerabilities (2026-12-10). The Worker bundle has only `hono`, `zod`, `@cloudflare/workers-oauth-provider` and the MCP SDK at runtime.

## 3. Findings

Severity: critical, high, medium, low, info. Line numbers are from before the fix commit.

| id | sev | area | finding | status |
| --- | --- | --- | --- | --- |
| SA-01 | medium | data safety | Custom field option edits removed every option missing from the body | fixed |
| SA-02 | medium | authorization | Comment, item edit and bulk change notices for issues outside the named space (notice spoofing) | fixed |
| SA-03 | medium | authorization | Any Project writer could change pull request automation (runs as the admin) and field kinds via the config patch | fixed (route); README path is a decision |
| SA-04 | medium | MCP | Space-limited grant could bulk-move items into a space it was not given (`toSid`) | fixed |
| SA-05 | medium | MCP, data safety | Label delete, priority and option removal, status list replace and bulk moves ran without `confirm` | fixed |
| SA-06 | medium | injection | CSV formula injection in the list and search exports | fixed |
| SA-07 | medium | exposure | The owner's business email as the push contact default in code and tests | fixed in the tree; history is a decision |
| SA-08 | low | MCP | `parentId` and `duplicateOf` not checked for space-limited grants | fixed |
| SA-09 | low | MCP | "Mark all notifications read" reached every space for space-limited grants | fixed |
| SA-10 | low | crypto | Encrypted state cookies not bound to their purpose | fixed |
| SA-11 | low | SSRF | GitHub client sent the token to any absolute URL | fixed |
| SA-12 | low | SSRF | Attachment proxy accepted `.` and `..` as owner or repo | fixed |
| SA-13 | low | DoS | JSON bodies and webhook bodies unbounded; unsigned deliveries read in full | fixed |
| SA-14 | low | data safety | Space removal wrote the README copy from the start of the request; consent row left | fixed |
| SA-15 | low | DoS | Smart commit key regex quadratic on long commit lines | fixed |
| SA-16 | low | exposure | Local home paths and the owner's first name in docs; `.gitignore` gaps | fixed |
| SA-17 | medium | exposure | Every commit's author email is a personal address | accepted: the owner keeps the full history (decision 1, 2026-12-10) |
| SA-18 | low | exposure | Internal agent notes in replica/ (build logs, session logs, permission notes) | open: decision 2 |
| SA-19 | low | authorization | Any writer can turn on sprint auto start and complete, which the cron runs as the consenting admin | open: decision 3 |
| SA-20 | low | authorization | `permissionOf` treats ADMIN on any linked repo as space admin | open: needs a live GitHub check (decision 4) |
| SA-21 | low | docs | architecture.md lists admin-only actions the code lets writers do | open: decision 5 |
| SA-22 | info | DoS | Rate limits count per isolate until the `ratelimits` bindings are added (security.md risk 1) | open: deploy config |
| SA-23 | info | authorization | `SpaceRoom` sockets do not re-check access while connected (security.md risk 7) | open: ids only, accepted |
| SA-24 | info | data safety | Space removal deletes the config block (sprint goals, workflow, rules) with no way back | open: decision 6 |
| SA-25 | info | authorization | PR rules live in the README, which any Project writer can edit on github.com, and run as the admin | open: decision 3 |
| SA-26 | info | data safety | Space removal leaves dashboards, stars, field history, rules in D1 (unreachable) | open: decision 6 |
| SA-27 | info | auth | Sign-out does not revoke MCP grants (separate, listed under Connected apps) | by design |
| SA-28 | low | DoS | Chunked multipart upload (no Content-Length) parsed without the size cap | fixed |

### Details and fixes

**SA-01 (medium) custom field options silently removed.** `worker/src/handlers/space-fields.ts:111-125`: `PATCH /spaces/:sid/fields/:fid` deleted every existing option not in `body.options`. Attack or accident: someone adds an option on github.com while a teammate has the edit dialog open; the teammate saves a rename and GitHub clears that option on every item. Fix: `FieldPatch.deletes` (shared/src/api.ts); an option neither kept nor named is a 409, like priorities (REV-08). The settings page names removed options and asks "Remove the option X? Every item set to X loses that value". Tests: `worker/test/space-fields.test.ts` (409, named delete), `app/test/space-settings.test.ts` (mock), `e2e/security-audit.spec.ts` SA-01 and SA-02.

**SA-02 (medium) notice spoofing under another space.** `worker/src/handlers/items.ts:657-664`: `POST /items/:iid/comments` took `body.sid` and notified with that space's key without checking the caller can open the space or that the issue is in it; `PATCH /items/:iid` (`items.ts:501-502`) and bulk label and assignee ops (`notify-hooks.ts notifyBatch`) had the same gap for issues outside the space. Attack: comment `@victim urgent` on your own public issue with `sid` of a private space; the victim gets "mentioned you in <space>" with a link into that space. Fix: notices and hints only when the issue is an item of that space (`idsInSpace`, `projectItemOf`). Test: `worker/test/notify.test.ts` "a comment on an issue that is not in the named space sends no notices".

**SA-03 (medium) admin-only settings through the config patch.** `worker/src/handlers/spaces.ts:402-419`: no role check, and the patch schema allows `automation.prOpened/prMerged` and `fieldKinds`. Attack: a writer sets "PR merged moves to Done"; moves and comments then appear under the consenting admin's GitHub account. Fix: changing `automation` (other than resending the same values) or `fieldKinds` needs space admin. Test: `worker/test/space-admin.test.ts` "admin-only settings in a config patch". The README can still be edited on github.com by any writer (decision 3).

**SA-04, SA-08, SA-09 (MCP space-limited grants).** `worker/src/mcp/server.ts:278-337`: only `itemId`, `afterItemId` and a few keys were checked. Attacks: `batch_update` with `{op:'transfer', toSid:<other space>}` moves an item out of the allowed space; `create_item` with `parentId` or `close_item` with `duplicateOf` changes an issue elsewhere; `mark_notifications_read {all:true}` touches every space. Fix: `toSid` must be allowed, `parentId` and `duplicateOf` are item ids to check, "mark all" is refused for limited grants. Test: `worker/test/mcp/tools.test.ts` "a bulk move into a space outside the grant...".

**SA-05 (MCP confirm).** `worker/src/mcp/tools.ts:159-164`: `set_labels` (route allows `delete`: removes the label from every issue in every repo), `set_priorities` and `edit_custom_field` (removed options clear values), `set_statuses` (replaces the list) and `batch_update` transfers were plain writes. A prompt-injected assistant could wipe labels without asking the person. Fix: `set_statuses` is destructive; `destructiveWhen` makes the others need `confirm: true` only when the body removes something or moves items. Tests: "MCP list replacing tools ask first..." (previews, no GitHub call; a label create still runs).

**SA-06 (medium) CSV formula injection.** `app/src/lib/backlog/bulk.ts:161-167` (used by the list and search exports) only quoted. An item titled `=HYPERLINK("https://evil.example","Click")` became a live formula in the teammate's spreadsheet. Fix: the shared reports cell (leading `'` before `= + - @`, tab, CR). Test: `app/test/csv-export.test.ts`.

**SA-07 (medium) owner's email in code.** `worker/src/notify.ts:132` defaulted the VAPID subject to the owner's business address; tests repeated it. Fix: `vapidSubject()`: `VAPID_SUBJECT`, else the app's https URL, else `mailto:admin@example.com`. Test: `worker/test/hardening.test.ts` SA-14 block. The address stays in history (commit 21061db): decision 1.

**SA-10 (low) purpose-bound encryption.** `worker/src/crypto.ts`: the sign-in state, MCP consent and MCP GitHub cookies were all plain AES-GCM with one key, so one could be presented as another (no exploit found, defence in depth). Fix: optional purpose as GCM additional data; stored tokens unchanged (no sign-out). Tests: hardening SA-10.

**SA-11 (low) token only to the API.** `worker/src/github.ts:134` used any `http...` path as the URL. Today only GitHub's own pagination links reach it, but one future call with a user-chosen URL would leak the token. Fix: absolute URLs must be on the API origin, otherwise the call fails before fetch. Test: hardening SA-11.

**SA-12 (low) proxy path segments.** `shared/src/api.ts:397`: `[\w.-]+` allowed `..`, so `/repos/../../contents/...` walked up the API path with the caller's token (GET only, fixed suffix). Fix: `.` and `..` refused, 100 characters at most. Test: hardening SA-12.

**SA-13, SA-28 (low) body limits.** `worker/src/routes.ts readInput` read any JSON body (up to the platform's 100 MB) into memory; the webhook read unsigned bodies in full; a multipart upload without Content-Length went straight to `formData()`. Fix: 1 MB JSON cap (README config is at most 60,000 characters), webhooks need a signature header and at most 25 MB (GitHub's own cap), multipart is read through `readLimited`. Tests: hardening SA-13 and SA-28.

**SA-14 (low) space removal.** `worker/src/handlers/space-admin.ts:15` wrote `removeConfigBlock` of the README loaded at the start of the request. Fix: re-read the README right before the write; the automation consent row is deleted with the space. Test: `space-admin.test.ts` (text added "a moment ago" survives).

**SA-15 (low) regex.** `worker/src/automation.ts:54`: `\b(KEY-(?:[A-Za-z0-9._-]+-)?\d+)\b` took 0.75 s on a 64 KB line of `APP-APP-...` (measured), per pushed commit. Fix: smart commits read the first 8,000 characters, 50 lines, 1,000 characters each. Test: hardening SA-15 (1 MB message under 200 ms, commands still parsed).

**SA-16 (low) docs and ignores.** Local home paths in `replica/design/README.md:42`, `live-recon-gap.md:3`, `status.md:221`, `wave5/batch-c.md:43`, `batch-d.md:47,49`, `batch-e.md:49`; the owner's first name in `bugs.md:142,176,178,180` and `build-log.md:3`. Redacted. `.gitignore` now also covers `playwright-report`, `.env*`, `.dev.vars.*`, `*.pem`, `*.p8`, `*.p12`, `*.key`.

**SA-17 (medium, open) author emails.** All 305 commits carry the owner's personal email as author. Only a history rewrite (for example `git filter-repo --mailmap`) changes it, which rewrites every commit id: decision 1.

**SA-19, SA-25 (open) automation as the admin.** `worker/src/handlers/sprints.ts:207-216` lets any writer set `auto`, and `automation.prOpened/prMerged` can be set by editing the README on github.com; both then act with the consenting admin's account (visibly, and only where that admin can write). See decision 3.

**SA-20 (open).** `worker/src/space.ts:234-238`: for organisation Projects, ADMIN on any of the first 20 linked repos makes a space admin. If GitHub lets a Project writer link a repo they administer, they become space admin in the app (remove space, rules, repos). Needs a live check on GitHub (this worker makes no GitHub calls).

## 4. Fork and open-source exposure

- No secret was ever committed; nothing needs rotating because of the repo. The pre-launch checklist in security.md (new production OAuth app, new `SESSION_KEY`, `WEBHOOK_SECRET` and VAPID keys) still applies.
- Two tracked binaries (`e2e/fixtures/media/large.png`, `sample.mp4`) are generated test patterns. No screenshots with real data are tracked.
- The live Jira recon notes list feature names only: no customer names, site URLs or third-party users.
- **GitHub Actions (recommended setup when added):** `permissions: contents: read` at the top of every workflow; `pull_request` (never `pull_request_target`) for anything that runs fork code; no secrets in PR workflows (tests need none: the GitHub mock and a fake `SESSION_KEY` cover them); pin third-party actions by commit SHA; deploy only from a protected `main` with a required review, from a separate workflow that uses an environment with its own secrets (Cloudflare API token scoped to Workers and D1 of this account); turn on Dependabot alerts, secret scanning and push protection; CODEOWNERS on `worker/`, `wrangler.jsonc` and `.github/`.

## 5. Decisions for the owner

1. **Rewrite history before the first public push?** Author emails on all 305 commits (SA-17) and the old push contact address (commit 21061db, SA-07) and local paths are only removable by rewriting history (`git filter-repo` with a mailmap and a replace-text file), which changes every commit id. Alternative: publish a fresh single-commit history. Either way, do it before anyone forks.
   **Owner's decision (2026-12-10): keep the full history as it is.** The author email in old commits and the old push contact in 21061db will be public. New commits can use the GitHub noreply address (GitHub, Settings, Emails, "Keep my email addresses private", then `git config user.email` with that address in this repository).
2. **Keep the internal notes public?** `replica/build-log.md`, `status.md`, `bugs.md`, `wave5/*.md`, `review*.md`, `ui-review.md`, `live-recon-gap.md` are agent working notes (now free of personal paths and names). Suggest moving a cleaned design summary to `docs/` and dropping the rest from the public tree.
3. **Where automation that acts as a person is configured.** Today PR rules live in the README (any Project writer can edit them on github.com) and sprint auto flags can be set by any writer, while the actions run as the consenting admin. Options: (a) move PR rules and sprint auto flags to D1 next to `automation_consent`, changeable by admins only, as `automation_rules` already are; (b) keep them in the README but make the cron and webhook ignore values not last written by an admin through the app (store a D1 hash of the admin-approved values). (a) is simpler and closes SA-19 and SA-25.
4. **Space admin for organisation Projects (SA-20).** Check on GitHub whether a Project writer can link a repo they administer; if yes, base space admin on the default repo only (or the org role), as the notification-rules comment already suggests.
5. **Which actions are admin-only (SA-21).** architecture.md marks config, statuses, priorities, components, sprint lifecycle and adopt as admin; the code lets writers do them (GitHub cannot tell a Project admin from a writer for personal Projects). Pick the policy, then either add `permissionOf` checks or reword the doc.
6. **A way back after "Remove space from the app" (SA-24, SA-26).** Removing deletes our README block (sprint goals, workflows, rules) for good, and leaves D1 rows that nothing can reach. Suggest keeping the removed block in a D1 `space_backups` row for 30 days (re-adopting the Project offers to restore it), and deleting the orphaned D1 rows with the same 30-day delay.
7. **Rate limit bindings.** Add the `ratelimits` block from security.md to `wrangler.jsonc` for production (SA-22).

## 6. Tests

All run on this branch after the fixes (2026-12-10):
- `pnpm -r typecheck`: clean (shared, app, worker).
- `pnpm test`: shared 287 passed, app 482 passed, worker 473 passed (0 failed).
- Playwright, whole suite (port 4194): 397 passed, 125 skipped (live-GitHub and opt-in specs), 0 failed; `e2e/security-audit.spec.ts` (2 tests) included.
- New tests: `worker/test/hardening.test.ts` (9), `worker/test/space-fields.test.ts` (+1), `worker/test/notify.test.ts` (+1), `worker/test/space-admin.test.ts` (+2), `worker/test/mcp/tools.test.ts` (+3), `app/test/csv-export.test.ts` (2), `app/test/space-settings.test.ts` (extended), `e2e/security-audit.spec.ts` (2).
