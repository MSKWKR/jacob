# JACOB: build plan

Spec lives in [handoff.md](handoff.md). This file is the order of work. You write the code; Claude reviews, explains, unblocks.

## Ground rules

- One milestone at a time. Each ends with a **Done when** check you can actually run or tap.
- Commit at the end of every milestone (the repo has no commits yet).
- Repo is public: no keys, no hostnames, no real CSV data. `.env` and `.venv/` are already ignored; add `node_modules/`, `dist/`, `*.db` when you create them.
- Layout (one repo, two halves):
  ```
  JACOB/
    app/        # Vite + TypeScript PWA  -> GitHub Pages
    server/     # FastAPI + SQLite       -> TrueNAS
    handoff.md
    PLAN.md
  ```

## Phase 0: De-risk before building (an evening or two)

The project is cheap to abandon, so find the deal-breakers first. Both spikes are throwaway.

**0.1 Does Jev work for your items?**
- Make an OpenRouter account, add a few dollars, create a key. Put it in `server/.env`.
- Read OpenRouter's Jev guide and the Decisions API reference. Don't guess the request shape.
- Write `server/spike_jev.py`: one `httpx` call with a Choice question over your draft categories.
- Run ~30 real items, including Chinese ones (雞腿便當).
- **Done when:** you've seen category plus probabilities for all 30 and know whether accuracy is acceptable. If it isn't, stop here or try a different classifier.

**0.2 Can an iPhone PWA reach the TrueNAS server?**
- Tailscale on TrueNAS and iPhone, MagicDNS and HTTPS certs on in the admin console.
- A 10-line FastAPI `/ping` with CORS allowing your Pages origin, exposed with `tailscale serve`.
- A static page on GitHub Pages that fetches `/ping`, added to the home screen from Safari.
- **Done when:** the installed PWA shows the server's reply over cellular or Wi-Fi with Tailscale on, and loads in airplane mode.

Decide your **8–12 categories** during 0.1. Name them clearly; Jev leans on the names.

## Phase 1: Skeletons

**1. App skeleton** (`app/`)
- `npm create vite` (`react-ts` template), `dexie` + `dexie-react-hooks` (`useLiveQuery`), `vite-plugin-pwa` for the manifest and service worker (offline shell). No router or state library: switch screens with `useState`. Dexie tables `entries` and `item_mappings`. GitHub Actions deploy to Pages.
- **Done when:** the deployed page installs and opens offline.

**2. Server skeleton** (`server/`)
- FastAPI, config (categories, threshold, model id, CORS origin, all from env or config), SQLite WAL schema, `/classify` stub returning a fixed category, `/sync`, bearer token check.
- **Done when:** curl against `/sync` round-trips an entry; wrong token gets 401.

## Phase 2: Local-only app

**3. Entry flow**
- `parseEntry("chicken bento 90")` returns `{item, amount}` (write this test-first; edge cases: no number, multiple numbers, `1,200`, decimals).
- Entry box, payment chip (remembers last), date picker, recent list, edit and delete (soft delete).
- **Done when:** you can use it as a plain offline ledger on your phone.

## Phase 3: Connect

**4. Sync, backup, export, settings**
- Settings screen (server URL, token). Sync on open: push changes since last cursor, pull the server's. Last-backed-up indicator, stale banner (>3 days), `storage.persist()`, Export JSON and CSV.
- **Done when:** wipe the app's data, sync with `since=null`, everything comes back. Export file opens from Files.

**5. Real classification**
- Promote the spike into `server/jev.py` (the only module that knows about OpenRouter): `classify(item, amount) -> (category, confidence)`, timeout, **no retries**, failure returns `unclassified`.
- Flow from the handoff: local mapping, then server mapping, then Jev, then threshold gives `ok` or `needs_review`. Confirm/change UI upserts `item_mappings` with `source='user'`.
- **Done when:** a new item auto-categorizes, a low-confidence one asks you, and the second time you type either it is instant with no network.

## Phase 4: Payoff

**6. Monthly summary:** one `summarize(entries, month)` function used by the UI, plus `GET /api/summary`.
**7. CSV importer:** *send Claude the header row and 3–5 sample rows first.* Then build with `--dry-run` first, encoding detection, dedupe key, unique-item classification with concurrency 10, single transaction.
**8. Accuracy script:** promote the Phase 0 spike into `item,expected_category` evaluation, then pick the confidence threshold from real data.

## Where Claude helps most

| Step | Claude's role |
|---|---|
| 0.1, 0.2 | Check the API shape from the docs, debug CORS and certificate problems |
| 1, 2 | Review config and schema; explain Dexie, service worker caching, Actions |
| 3 | Review `parseEntry` tests and edge cases |
| 4 | Review the sync logic (last-write-wins, tombstones, cursors). This is the easiest place to get subtle bugs |
| 5 | Review error handling around the alpha API |
| 7 | Write the parser against your real columns with you |

## Open items (yours)

- [ ] 8–12 category names
- [ ] OpenRouter account and key
- [ ] Tailscale on TrueNAS and iPhone, HTTPS and MagicDNS enabled
- [ ] Public GitHub repo
- [ ] Old CSV header row and a few sample rows (needed at step 7)
