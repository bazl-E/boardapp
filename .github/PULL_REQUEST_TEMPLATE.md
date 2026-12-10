## What this changes

<!-- One or two sentences. Link the issue: "Fixes #123". -->

## Why

<!-- The problem it solves for people using boardapp. -->

## How I tested it

<!-- Tick what you ran; say what you checked by hand. -->

- [ ] `pnpm -r typecheck`
- [ ] `pnpm test`
- [ ] `pnpm build`
- [ ] `npx playwright test` (or the specs that cover this change)
- [ ] Checked by hand at desktop and 375 px phone width (UI changes)

## Screenshots

<!-- For UI changes: before and after. Remove anything private. -->

## Checklist

- [ ] New or changed API routes have an MCP tool or a reason in `NOT_TOOLS`, and a mock handler
- [ ] Anything that removes data asks first
- [ ] New D1 tables or columns come in a new migration that only adds
- [ ] UI text is plain English in sentence case, with no em-dashes
- [ ] No secrets, tokens or personal data in code, tests, screenshots or this description
