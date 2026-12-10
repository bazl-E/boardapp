# Wave 5, batch E: navigation, search, filters and motion

Branch `wave5-e`. Rows from `replica/live-recon-gap.md` section 1. All 18 rows are built; two have a stated limit (129, 22).

## Rows

| # | feature | status | what was built |
|---|---|---|---|
| 18 | Board search clear button | done | An x inside the board search box ("Clear search text") clears only the text, keeps the other filters and puts focus back (FilterBar.svelte). |
| 20 | Value counts in the Filter popover | done | Each Basic value shows how many items in the current view it matches: type, priority, status, assignee (with me and unassigned), labels, epic, component, version, sprint, flagged. The extra values in MoreFilters (reporter, created, updated, resolution, watching, points) have no counts. |
| 22 | Advanced rule builder | done, with a limit | New fields: summary, text, created, updated, due, resolved, story points and the space's Project custom fields (iteration fields left out). New operators: contains, does not contain, before, after, greater than, less than, is empty, is not empty. Built-in fields become query text. Custom field rules are kept in the URL as `fr=` and always combine with AND, even when the tab is set to OR; the tab says so. |
| 48 | Default tab, rename, reorder | done | Space settings > Details > Tabs: a name box per tab (admins), a "Default" radio, and the existing order and show controls. Stored in the space config `tabs` entry (`default`, `labels`). `/s/KEY` opens the default tab; the space switcher, sidebar, spaces list, Starred menu and 404 page link to `/s/KEY`. Kept to the Tabs section of the Details page. |
| 49 | Archived items and Attachments tabs | done | "Add the Archived items tab" and "Add the Attachments tab" in the Tabs section (config `tabs.added`). Archived items lists the whole space with search and Restore. Attachments lists every attachment in the space with kind filter and search, joined to the loaded items. New route `GET /spaces/:sid/attachments` (one git tree read per linked repo, up to 10; `partial` when GitHub truncates). The Calendar tab stays out. |
| 50 | Space menu | done | The Space actions menu adds Star space, Share and access, Manage access on GitHub, Save as template (opens the Template section), a Colour picker (admins, writes config `color`, tints the space badge) and Remove space (opens the Danger zone). There is also a star button and a Share button next to the space name. |
| 51 | Share dialog and access | done | Share dialog: the space link with Copy, a searchable list of people with access from the members route ("Can edit" = can be assigned, so write access; "Can view" = mention only, read access), and "Manage access on GitHub" links for each repo and the Project. GitHub only shows full collaborator roles to people with push access, so the dialog shows edit or view, not admin or maintain. |
| 121 | Search dropdown with recent items | done | The top bar search box is a combobox with a dropdown: recently viewed items when empty, and a "Search with a query" link. |
| 122 | Live results and query link | done | While typing: matching items already loaded in the app come first (exact key, key prefix, then title words). Server results follow after a 250 ms pause and repeats are dropped. Also "See all results for ..." and "Search with a query" (`/search?mode=query&q=...`). Arrow keys and Enter work. |
| 126 | Saved filter description, viewers, editors | done | D1 migration 0010: a `description` column and a `saved_filter_shares` table (login, can_edit). The Save filter dialog and a new Details dialog on the Filters page take a description and Viewers and Editors (GitHub logins). Shared filters appear in the recipient's list with "Shared by @owner, you can view or edit". Viewers only run or copy. Editors may change name, description and query. Only the owner stars, moves, shares or deletes. Sharing with a whole space stays as it was (space config). |
| 127 | Default filters | done | Built-in filters on the Filters page (a list) and the Search page (a "Default filters" menu): My open work, Reported by me, All work, Open work, Done work, Viewed recently (this browser's recent keys), Created, Resolved and Updated recently (last week). |
| 129 | For you tabs and Worked on | done, with a limit | Tabs (in `?tab=`, arrow keys move between them): Worked on (default), Viewed (grouped by day), Assigned to me, Starred (spaces, items, filters), Watching. Worked on means items you are assigned to or created that changed in the last 30 days. Our query language has no `involves:` field, so items you only commented on or were mentioned in are not included. |
| 130 | Recent menu by day | done | "Recent" in the top bar lists viewed items under Today, Yesterday and Earlier (local day), and links to the For you Viewed tab. |
| 131 | Stars and Starred menu | done | D1 table `stars` (space or item, a copy of key and title, at most 200 per person, removed with the space or the user). Routes `GET/PUT/DELETE /me/stars`. Star buttons on the space header, in the space menu and in the item view header. "Starred" in the top bar shows starred spaces, items and starred filters, and links to the For you Starred tab. |
| 142 | Popover motion | done | Menus, the Filter popover and its submenus, the Custom filters panel and the search dropdown fade in and rise 8 px over 150 ms. ContextMenu, CommandPalette and BulkBar were not changed. |
| 143 | Modal motion | done | Modal and ConfirmDialog fade the backdrop and scale 95 to 100 percent over 250 ms. |
| 144 | Button and menu item fades | done | `.btn` colour changes take 150 ms and `.menu-item` hover 50 ms (motion tokens in tokens.css). |
| 147 | 404 page | done | `app/src/routes/+error.svelte`: the status code, a short reason, the address, and links to the space (under `/s/KEY`), All spaces, For you and Search. |

All motion is CSS that runs on open only, so closing is instant and tests are not slowed. Everything is off with `prefers-reduced-motion` (a test checks this).

## API, data and MCP

- Migration `worker/migrations/0010_stars_filter_shares.sql`: tables `stars` and `saved_filter_shares`, plus `saved_filters.description`.
- New contract file `shared/src/nav.ts`: `GET/PUT/DELETE /me/stars` and `GET /spaces/:sid/attachments`. `SavedFilter` gains `description`, `owner`, `access`, `viewers` and `editors`. POST and PATCH `/filters` take `viewers` and `editors` (each a list of logins, at most 25).
- Worker: `worker/src/handlers/nav.ts` (new), and the saved filter handlers in `user.ts` were rewritten. A filter shared with someone who cannot open its space only gives them the query text; running it uses their own GitHub access.
- Space config `tabs` gains `added`, `default` and `labels` (optional, kept small for the README limit).
- MCP read tools: `list_stars` (limited to the spaces a restricted grant allows) and `list_space_attachments`. `list_saved_filters` now includes filters shared with you. No MCP tools write stars: the route has no space in its path, so a space-limited grant could not be checked. Say if you want them.
- Mock: `app/src/lib/shell/mock-nav.ts`, registered in `app/src/lib/api.ts`.

## Tests

- Worker: `worker/test/nav.test.ts` (7 tests): stars (own only, cascade on space removal, refusals, header check), filter description, viewers and editors (who may do what, case-insensitive login, both lists, bad input), space attachments (tree parsing, a repo without the branch, truncation, unknown space).
- App unit: `app/test/nav-wave5.test.ts` (16 tests): recent by day, search suggestions and merging, star groups, space tint, optional, default and renamed tabs, default filter and For you queries parse, attachment rows, and the mock routes. `app/test/filters-wave5.test.ts` and new cases in `shared/test/filters.test.ts` cover value counts, operators and custom field rules.
- E2E: `e2e/nav-wave5.spec.ts` (NAV-1 to NAV-9) covers search dropdown, Recent, stars and Starred, default filters, filter sharing, For you tabs, share dialog, space menu, and tabs (rename, default, Archived items, Attachments). `e2e/nav-wave5-filters.spec.ts` (NF-1 to NF-8) covers the search clear button, value counts, advanced rules, the 404 page, reduced motion and timings.
- Changed on purpose: `e2e/for-you.spec.ts` now clicks the For you tabs, since the sections became tabs.
- Results: `pnpm -r typecheck` 0 errors. `pnpm test` all pass (shared 217, app 294, worker 397). Both batch E specs: 17 passed. Whole Playwright suite: 280 passed, 0 failed, 125 skipped (the visual screenshot set, which needs VISUAL=1).

## Note on the Playwright lock

This session could not create `/Users/bazie/Downloads/Books/boardapp/.e2e-lock`: the folder is outside the session's allowed paths and the permission prompt cannot be answered in this run. So Playwright ran on a private port, 4193, through a temporary config in `e2e/artifacts/` (not committed, deleted afterwards). It never used the shared port 4174.

## For the owner

1. Worked on (129) uses assignee or reporter plus updated in the last 30 days. A true "involves me" (comments, mentions) would need a new query field backed by GitHub search `involves:@me`. Do you want that?
2. Star write tools for MCP: left out (see above). Do you want them, limited to a grant's spaces through the body's `spaceId`?
3. Share dialog roles come from the members route (edit or view). Showing admin and maintain would need the collaborators API, which needs push access to the repo.
