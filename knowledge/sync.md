# Sync

One user, one phone. Code: `server/jacob/sync.py`, `app/src/lib/sync.ts`, `app/src/lib/merge.ts`.

## Rows

```
entry    {id, item, amount, category|null, confidence|null, status, source, payment_method|null,
          occurred_on, created_at, updated_at, deleted, dedupe_key|null}
mapping  {item (normalized), category, source, updated_at}
```

`status`: ok, pending, needs_review. `source`: user, jev, import. Deletes are tombstones (`deleted: 1`).
Timestamps are UTC with 3 millisecond digits and `Z`, so they compare as strings. `occurred_on` is the phone's
local date. A changed row gets `updated_at = max(now, old + 1 ms)`.

## Merge

- Entry: a strictly newer `updated_at` wins. On a tie the stored copy stays.
- Mapping: `user` beats non-`user` regardless of time; otherwise newer wins.

## Request

`POST /api/v1/sync`, `Authorization: Bearer <token>`:

```
{since: int|null, server_id: string|null, changes: {entries: [...], item_mappings: [...]}}
-> {cursor, server_id, full_resync, changes: {entries, item_mappings}, categories}
```

- The cursor is a change counter on the server, not a time. `since: null` returns everything.
- The answer has every row changed after `since`, plus the stored winner of any pushed row that lost.
- `full_resync` is true when `server_id` differs or `since` is ahead of the server (database replaced or
  restored). The phone then marks all its rows dirty and sends them again, once per run. A snapshot rollback or hand
  copy keeps `server_id`: see the [warning](operations.md#restore).
- At most 1000 rows per list (the app sends 500) and 5 MB. One invalid row fails the whole push with 422.
  Limits: item 500 characters, category 100, dedupe_key 200.

## When the app syncs

On open, on return to the foreground, on coming online, about 1.5 s after a change, and with **Sync now** or
**Save and test**. iOS does not sync in the background.

A run pushes dirty rows, pulls changes, then classifies pending items and pushes those results. A row edited while
a request is in flight stays dirty. After 3 days without a successful sync the app shows a warning.

A new or wiped phone gets everything back with its first sync.
