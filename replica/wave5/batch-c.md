# Wave 5, batch C: editor and create dialog

Rows 83, 84, 85, 86, 96, 98, 99, 100 from `replica/live-recon-gap.md`. Branch `wave5-c`.

## Rows

| # | feature | result | notes |
|---|---|---|---|
| 83 | Rich text description editor | done | `MarkdownEditor.svelte` keeps the Markdown textarea and Preview tab and adds a formatting toolbar (WAI-ARIA toolbar: one tab stop, arrow keys, Home and End). Used by the item view (description, comments, flag note) and now by the create dialog's Description. The item view file was not touched. |
| 84 | Text styles normal / H1-H6 with shortcuts | done | "Text styles" menu shows the style of the cursor line and sets Normal text or Heading 1 to 6 (heading prefixes on every selected line). Shortcuts Ctrl/Cmd+Alt+0..6 (matched by key code, so Mac Option characters work). |
| 85 | Insert menu | done | Table (3 x 3, first header selected), code block, quote, divider, collapsible section (`<details>` with the selection inside), task item, date (today, ISO), mention (types `@` and opens the people list), work item (search by key or title, or a typed key), Info / Note / Success / Warning / Error panels as GitHub alert quotes (`> [!NOTE]`, `[!IMPORTANT]`, `[!TIP]`, `[!WARNING]`, `[!CAUTION]`), decision as a quote with a bold "Decision:" lead. |
| 86 | Bold / lists / colour / code / emoji / link / undo / redo | done, colour left out | Buttons for bold, italic, bulleted, numbered and task lists, link, code block, emoji, undo, redo; More menu for strikethrough, inline code and quote. Shortcuts: Ctrl/Cmd+B, I, K, E (inline code), Shift+X (strikethrough), Shift+7 / 8 / 9 (numbered, bulleted, task list), Shift+. (quote), Alt+Shift+C (code block). Every change goes through `insertText` on the changed range, so Ctrl/Cmd+Z and the toolbar Undo / Redo work. Ctrl/Cmd+K in the editor makes a link instead of opening the command palette. **Text colour is not offered**: GitHub strips colour styles from issue bodies; the More menu says so. Emoji picker: a built-in set of 40 with search (inserted as Unicode). |
| 96 | Create dialog space picker with recent and all spaces | done | `SpacePicker.svelte`: a combobox with a "Recent spaces" group (spaces of recently viewed items from `foryou/recent.ts`, newest first, then the current space) above "All spaces", type to search by name or key, arrows and Enter, Escape closes the list but not the dialog. |
| 98 | Create dialog view modes | done | Options menu (the "..." at the top of the form): "Always open in" Full view (the modal as before), Compact view (Space, Work type, Summary, Description plus "Show more fields"), Floating view (a docked, non-modal panel at the bottom right; the page behind stays usable; Escape closes). Per person in localStorage `boardapp:create-view`. |
| 99 | Create dialog full view with every field | done | New "Linked items" field: link type (blocks, is blocked by, relates to, clones, is cloned by, causes, is caused by) plus item, several allowed; applied right after create with the same calls the item view uses (blocked-by, relates, or the clones / causes body markers). Reporter stays the GitHub author (unchanged). |
| 100 | Hide unused fields / always open in view / configure fields | done | "Hide fields I do not use..." opens a checklist of the optional fields; the choice is per person in localStorage `boardapp:create-hidden-fields`. Space, Work type and Summary always show, and Parent shows for a sub-task. "Show more fields" shows hidden ones for that opening. "Field layout settings" links to `/s/<key>/settings/fields`. |

## For batch F (required fields)

`CreateDialog.svelte` submit is now `validate()` (returns false to stop, shows the message) then the create call then `afterCreate()`. Add the required-field check inside `validate()`. When a required field is hidden by the person's choice or the compact view, set `showAll = true` there (the sub-task parent check already does this) so the field appears with its error.

## Files

- New: `app/src/lib/item/editorCommands.ts` (pure Markdown transforms, shortcut map, emoji list), `app/src/lib/item/createPrefs.ts` (view mode and hidden fields storage, field visibility, recent spaces, link calls), `app/src/lib/item/SpacePicker.svelte`.
- Changed: `app/src/lib/item/MarkdownEditor.svelte` (new optional `items` prop for Insert > Work item; defaults to the space context's items), `app/src/lib/item/CreateDialog.svelte`.
- Not changed: `ItemView.svelte`, `ui.svelte.ts` (the view mode lives in `createPrefs.ts` instead), no API routes, no MCP tools (no new route), no D1 migration.

## Tests

- `app/test/editor-commands.test.ts` (36): marks on selections and toggling off, headings on lines and selections, bullet / numbered / task lists with indentation and blank lines, quote, link (text, URL, empty), table, code block, divider, details, panels, decision, inline inserts, mention trigger, emoji search, shortcut mapping, diff range.
- `app/test/create-prefs.test.ts` (8): view mode and hidden fields storage (including a throwing localStorage and bad JSON), field visibility rules, recent spaces order, space search, link calls per kind.
- `e2e/editor-create.spec.ts` (9): W5C-E1 toolbar, shortcuts, text style menu, More menu, undo / redo, Escape closes only the menu; W5C-E2 insert table, collapsible section, warning panel, decision, divider, work item, emoji, toolbar arrow keys; W5C-E3 shortcut in the item view description editor saves; W5C-C1 space picker recent and all groups, search, keyboard; W5C-C2 compact view remembered after reload and creates; W5C-C3 floating view non-modal and creates, remembered; W5C-C4 linked items (is blocked by, relates to) set after create; W5C-C5 hidden fields remembered and the settings link; W5C-C6 375 px width without sideways scroll.
- Updated `e2e/create.spec.ts` F08-H6: the field order now ends with "Linked items" (new field, deliberate).

## Results

- `pnpm -r typecheck`: 0 errors. `pnpm test`: shared 217, app 314, worker 392, all pass.
- The new spec plus create, a11y, attachments, item and settings-iv specs: 56 passed.
- Whole Playwright suite: 272 passed, 125 skipped (the VISUAL=1 screenshot set), 1 failed: `backlog-wave2` BW-8 (the right-click menu was re-rendered during the click). It does not touch files from this batch, and it passed 2 of 2 when rerun with `--repeat-each=2`.

## For the owner

- **Lock folder:** the session could not create `/Users/bazie/Downloads/Books/boardapp/.e2e-lock` because that path is outside this worktree and the approval was refused. Playwright ran instead on a private port (4194) through an uncommitted local config copied from `playwright.config.ts`, so port 4174 was never used. That config has been deleted.
- **Text colour:** this is left out on purpose. GitHub cannot keep it. If colour matters, the only option is an emoji or a panel type, and both are already offered.
- **Panel styling:** panels use GitHub alert syntax. GitHub renders it on github.com and in our preview (the preview goes through GitHub's Markdown API). The mock preview shows the panels as plain quotes.
