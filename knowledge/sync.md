# Sync

Each ledger has its own rows, server ID and cursor. Multiple phones may sync the same ledger by signing in to the same Firebase account.
Code lives in `server/jacob/sync.py`, `app/src/lib/sync.ts` and `app/src/lib/merge.ts`.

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

`POST /api/v1/sync` uses `Authorization: Bearer <firebase-id-token>` and `X-Jacob-Ledger: <ledger-id>`.
The session route returns the authenticated ledger ID during sign-in.

```
{since: int|null, server_id: string|null, changes: {entries: [...], item_mappings: [...]}}
-> {cursor, server_id, full_resync, has_more, changes: {entries, item_mappings}, categories}
```

- The cursor is a change counter on the server. `since: null` starts a full pull. Each page contains up to 200 changes across entries and mappings, plus any conflict winners from that push. Continue with the returned `cursor` and `server_id` while `has_more` is true.
- `full_resync` is true when `server_id` differs or `since` is ahead of the server (database replaced or
  restored). The phone then marks all its rows dirty and sends them again, once per run. A snapshot rollback or hand
  copy keeps `server_id`: see the [warning](operations.md#restore-a-ledger).
- At most 1000 rows per list (the app sends 500) and 5 MB. One invalid row fails the whole push with 422.
  Limits: item 500 characters, category 100, dedupe_key 200.
- Create and update timestamps may be up to five minutes ahead of server time. The latest expense date is 1,830 days ahead of the server's UTC date. Invalid dates leave the batch unsynced.
- `429` means the write limit was reached. Try again after the `Retry-After` interval. `507` means ledger storage or the ledger count limit is full.

## When the app syncs

On open, on return to the foreground, on coming online, about 1.5 s after a change, and with **Sync now**.
An open app retries a connection failure every 30 seconds. iOS does not sync in the background.

A run pushes dirty rows, pulls changes, then classifies pending items and pushes those results. A row edited while
a request is in flight stays dirty. After 3 days without a successful sync the app shows a warning.

A new or wiped phone gets everything back with its first sync.
