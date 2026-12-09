# Contract requests from the app

The app works with the contract as it is (see the workarounds). These would make it better. None blocks the UI.

1. **Comments in live hints.** A new or edited comment sends an `items` hint today (if at all), so the app refetches
   the item, its comments and the list. A `{ t: 'comments', itemId, by, at }` hint would let it refetch only the
   comments. Workaround: on every `items` hint the app also invalidates `['comments', id]`.

2. **One item by number.** `/s/[key]/item/[n]` needs the item id for `GET /items/:iid`, so the full page waits for the
   whole item list. A `GET /spaces/:sid/items/by-number/:n` (or `?number=` on the list) returning `ItemDetail`
   would let a shared link open quickly in big spaces. Workaround: the page reads the cached list (fast after the
   first load).

3. **Positions in single-item responses.** Rank, fields and create return `position: -1`. The app keeps the
   optimistic position, and new items go last until the next list refetch. Returning the neighbour (`afterItemId`)
   in the rank response would let the app place the item exactly. Low priority.

4. **Batch results with items.** `/batch` results carry only `ok`/`error`, so after a bulk edit the app refetches the
   whole list. Returning the changed `Item` (as the schema already allows with `item?`) would save that refetch on
   big spaces.

5. **Member list for @mentions.** `GET /spaces/:sid/members` is used both for assignees and for @mention
   autocomplete; a `role` or `canAssign` flag would let the assignee picker hide people who cannot be assigned
   (GitHub refuses assignees without repo access).

6. **Label colours on create.** `PUT /spaces/:sid/labels` `create` needs a colour; the app sends `ededed` for labels
   made from the label picker. A server-picked colour (colour optional) would give new labels distinct colours.
