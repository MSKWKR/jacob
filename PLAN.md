# Goal

Finish JACOB v1: a single-user, local-first bookkeeping PWA (iPhone) plus a FastAPI + SQLite sync/classify
server, so that the only things left for the owner are filling in `.env`, the in-app settings, and account-side
setup (OpenRouter key, Tailscale key, GitHub push and Pages toggle). Product spec: `handoff.md` (read it; it is
gitignored on purpose). The original phase plan is kept at `knowledge/original-plan.md`. Where this file and those
differ, **this file wins**.

# Constraints

- Stack: `app/` = Vite + React + TypeScript (strict) + Dexie + dexie-react-hooks + vite-plugin-pwa. No router, no
  state library, no UI kit, no chart library in v1. `server/` = Python >=3.12, FastAPI, pydantic v2,
  pydantic-settings, httpx, stdlib `sqlite3` (WAL). No ORM. Python deps managed with `uv` (`uv.lock` committed),
  npm with `package-lock.json` committed. Use current stable versions.
- Keep code small and readable; comments only for non-obvious reasons. No features beyond this plan.
- Public repo: no secrets, hostnames, personal data or real CSV rows anywhere, including tests and docs.
- **Never run `git commit`, `git push`, or change git config/remotes.** Never call the real OpenRouter API. Never
  read files outside this repo looking for credentials.
- Do not edit `handoff.md` or `knowledge/original-plan.md`. Only the orchestrator edits `PLAN.md`.
- Edit only files your task owns. All tests run offline.
- Out of scope: charts, budgets, push notifications, receipt scanning, card sync, agent/proposal APIs, Cloudflare.
- Decisions taken: SQLite stays (one phone, one writer; the platform's shared Postgres is not needed here). Endpoints
  are under `/api/v1/` to match the platform's versioned-API rule. Image registry default is GHCR (needs no extra secret).

# Shared contract (every task must follow this exactly)

**Row shapes on the wire (JSON), same field names in SQLite and Dexie**

```
Entry        {id, item, amount, category|null, confidence|null, status, source, payment_method|null,
              occurred_on, created_at, updated_at, deleted, dedupe_key|null}
  id: UUID string; amount: finite number, 0 < amount < 1e9; status: ok|pending|needs_review;
  source: user|jev|import; payment_method: cash|card|cod|null; occurred_on: YYYY-MM-DD (a real date); deleted: 0|1
ItemMapping  {item (normalized), category, source: user|jev|import, updated_at}
```

Timestamps are ALWAYS UTC with exactly 3 millisecond digits and `Z` (`2026-01-31T08:05:09.123Z`), so string comparison
equals time comparison. The server rejects any other format (422). Whoever modifies an existing row sets
`updated_at = max(now, old.updated_at + 1ms)` so clock skew never makes a newer edit lose.
`occurred_on` is the phone's LOCAL calendar date, never derived from `toISOString()` (Taiwan is UTC+8).

**normalize(item)**: Unicode NFKC, lowercase, NFKC again (makes it idempotent), collapse every whitespace run to one space, trim. Both halves are tested
against `shared/normalize_cases.json`. "Whitespace" is this explicit class on both sides (JS `\s` and Python `\s` differ):
`[\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]`.

**Merge rules (implemented identically on both sides)**
- Entry: strictly newer `updated_at` wins. Equal timestamp: server's copy stays.
- ItemMapping: a `user` row always beats a non-`user` row regardless of time; otherwise strictly newer `updated_at` wins.

**Cursor**: the server stores a hidden integer `rev` per row, from one monotonically increasing counter in a `meta` table,
bumped for every real change to an entry or mapping (writing an identical row is a no-op and does not bump). The cursor
is that integer, NOT a timestamp. Field limits: item 1..500 chars (Unicode code points), category 1..100, dedupe_key <= 200. All Entry fields must be present (null, not omitted). One invalid
row fails the whole push (422), so the app must enforce these limits on input, edit and JSON import. `meta` also has `server_id` (random UUID created with the DB).

**HTTP API** (JSON; `Authorization: Bearer <token>` on everything except `/health`)
- `GET /health` -> `{"status":"ok"}`; no auth; checks the DB is openable; reveals nothing else.
- `POST /api/v1/sync` body `{since: int|null, server_id: string|null, changes:{entries:[Entry], item_mappings:[ItemMapping]}}`,
  at most 1000 rows per list. Response `{cursor:int, server_id, full_resync:bool, changes:{entries,item_mappings}, categories:[string]}`.
  One transaction. Returns every row with `rev > since` (all rows if null) PLUS the server's winning version of any pushed
  row that lost the merge, even if its rev is old. If the client's `server_id` is non-null and different, or `since` > current
  rev (server DB was replaced/restored), the server still merges the push, treats `since` as null and sets `full_resync:true`;
  the client then marks ALL its local rows dirty and syncs once more.
- `POST /api/v1/classify` body `{item, amount|null}` -> `{category|null, confidence|null, status, source|null, mapping: ItemMapping|null}`.
  Order: server mapping (ignored if its category is no longer in the configured list) -> Jev -> threshold. Mapping hit:
  status ok, confidence null, source = mapping source. Jev confidence >= threshold: status ok, source jev, and store+return a
  `jev` mapping. Below: status needs_review with the suggested category, no mapping stored. Jev failure/disabled: HTTP 200 with
  status pending and nulls. Never retry.
- `GET /api/v1/summary?month=YYYY-MM` -> `{month, total, count, by_category:[{category|null, total, count}]}`, excluding deleted rows,
  sorted by total desc then category name (null last on ties), totals rounded to 2 decimals BEFORE sorting. The app's `summarize(entries, month)`
  returns the same shape. Both are tested against `shared/summary_cases.json`.
- Errors: `{"detail": ...}`. 401 bad/missing token, 403 if an `Origin` header is present and not the configured one, 413 body > 5 MB.

**Jev request** (from OpenRouter docs, read 2026-12-24): `POST https://openrouter.ai/api/v1/decisions` (configurable; `/api/alpha/decisions`
is the legacy path), headers `Authorization: Bearer`, JSON body
`{"model":"typesafe/jev-1.14","state":{"item":"...","amount":90},"questions":{"category":{"type":"choice","instructions":"...","criteria":{"Food":"description",...}}}}`.
Options are the KEYS of `criteria`. Response: `answers.category` = `{"type":"choice","choice":"Food","probabilities":{"Food":0.93,...},"confidence"?:0.9}`;
`type` may be `"refusal"` with no other fields. Errors: 4xx/5xx with `{"error":{"code","message"}}`. Our confidence =
`probabilities[choice]`, else the `confidence` field, else failure. An unknown choice, a value outside 0..1, malformed JSON, refusal,
timeout or non-2xx are all failures.

**Settings (env, prefix `JACOB_`)**: `JACOB_TOKEN` (required, >=32 chars), `JACOB_ALLOWED_ORIGIN` (required, exact origin, no path/trailing slash),
`JACOB_OPENROUTER_API_KEY` (optional; empty = classification disabled with one startup warning), `JACOB_MODEL` (default `typesafe/jev-1.14`),
`JACOB_DECISIONS_URL`, `JACOB_CONFIDENCE_THRESHOLD` (0.8), `JACOB_CLASSIFY_TIMEOUT_SECONDS` (10), `JACOB_DB_PATH` (`data/jacob.db`),
`JACOB_CATEGORIES_FILE` (`../config/categories.json` relative to `server/`; image sets an absolute path), `JACOB_BACKUP_DIR`
(`data/backups`), `JACOB_BACKUP_HOUR` (3). Startup fails with a clear message (never printing the value) if a required value is missing, too short,
or still a `change-me` placeholder.

**`config/categories.json`**: `[{"name":"Food","description":"..."}...]`, the one place categories are edited. The server uses it as Choice
options and sends the names in every sync response; the app bundles it as its default until the first sync, then prefers the server's list.

# Tasks

## T1: Shared fixtures, config and ignore files
- Owns files: `.gitignore`, `.dockerignore`, `.editorconfig`, `config/categories.json`, `config/import.example.toml`, `shared/normalize_cases.json`, `shared/summary_cases.json`
- Depends on: none
- Do:
  - Extend `.gitignore` (keep existing lines): `node_modules/`, `dist/`, `*.db`, `*.db-*`, `*.csv` , `data/`, `config/import.toml`, `.env.*` but not `.env.example`, Python/pytest/ruff caches, Playwright output, `__pycache__/`.
  - 11 default categories: Food, Groceries, Transportation, Housing, Utilities, Health, Shopping, Entertainment, Education, Travel, Other; each with a one-line description giving distinguishing examples (Food = meals and drinks bought ready to eat; Groceries = ingredients and supermarket).
  - `import.example.toml`: `[columns]` (date, item, amount, category, payment, type; each optional, empty = auto-detect), `date_formats` list, `expense_types`/`income_types` lists, `[category_map]` old = new, `[payment_map]`. Comment each key.
  - `normalize_cases.json`: list of `{input, expected}`, 12+ cases (case, tabs/newlines, full-width letters/digits/space U+3000, Chinese, empty). `summary_cases.json`: list of `{name, month, entries, expected}` with entries as full Entry objects; cover month boundaries, deleted, pending(null), decimals such as 0.1+0.2, ties, empty month.
- Acceptance criteria:
  - All JSON/TOML files parse (`python3 -c` with json/tomllib).
  - `git check-ignore .env app/node_modules server/data/jacob.db x.csv config/import.toml handoff.md` lists all six; `.env.example` is not ignored.
- Status: done

## T2: Server core
- Owns files: `server/pyproject.toml`, `server/uv.lock`, `server/.python-version`, `server/jacob/*.py` (`__init__`, `config`, `db`, `normalize`, `models`, `sync`, `jev`, `classify`, `summary`, `auth`, `main`), `server/tests/conftest.py`, `server/tests/test_{config,db,normalize,sync,jev,classify,summary,api}.py`, `server/tests/fake_jev.py`
- Depends on: T1
- Do:
  - Implement the whole contract above. `jacob.main:create_app(settings=None)`; run with `uvicorn --factory jacob.main:create_app`. No interactive docs/openapi routes.
  - `db.connect(path)` (WAL, busy_timeout 5000, foreign_keys on, Row factory), `db.migrate(conn)` using `PRAGMA user_version`; schema per handoff plus `rev`. `db.transaction(conn)` uses `BEGIN IMMEDIATE`. `sync.upsert_entry(conn, entry) -> bool` and `sync.upsert_mapping(conn, mapping) -> bool` are the ONLY write paths (merge rules + rev bump); the importer reuses them.
  - Pushed entry whose non-null `dedupe_key` already belongs to a different id: store it with `dedupe_key` null rather than failing the sync.
  - `jev.py` is the only module that knows OpenRouter. `async classify(item, amount, *, client, settings, categories) -> tuple[str, float] | None` (None = failure). Log failures by kind and status code, never the key, token or item text.
  - Auth is a pure ASGI middleware that rejects before the body is read, `hmac.compare_digest` on bytes; CORS middleware is outermost so preflight works and 401/403 still carry CORS headers. CORS allows only the configured origin, methods GET/POST, headers Authorization/Content-Type, no credentials. Enforce the 5 MB limit for chunked bodies too.
  - `fake_jev.py`: small runnable ASGI app (`uvicorn tests.fake_jev:app`) speaking the documented response shape, deterministic by item text (used by e2e): contains "bento"/"便當" -> Food 0.95; "mystery" -> Other 0.4; "fail" -> HTTP 502; else Shopping 0.9.
  - pyproject dev group: pytest, ruff, respx, pip-audit. Configure ruff (E,F,I,B,UP,S with S101 off in tests) and pytest.
- Acceptance criteria:
  - In `server/`: `uv sync --frozen` ok; `uv run pytest -q` passes; `uv run ruff check .` and `uv run ruff format --check .` clean; `uv run pip-audit` reports no known vulnerabilities.
  - Tests exist proving: round-trip sync; restore with `since=null`; tombstone sync; LWW with losing push returning the winner; user mapping beats newer jev mapping; no-op push does not bump cursor; `full_resync` on foreign server_id and on since > rev; bad timestamp/date/NaN/negative amount 422; 401 wrong token; 403 wrong origin; preflight OK; 413; every Jev failure mode returns pending after exactly ONE upstream call; below-threshold stores no mapping; placeholder token fails startup.
- Status: done

## T3: App scaffold and data layer
- Owns files: `app/package.json`, `app/package-lock.json`, `app/tsconfig*.json`, `app/vite.config.ts`, `app/eslint.config.js`, `app/index.html`, `app/public/**`, `app/src/main.tsx`, `app/src/vite-env.d.ts`, `app/src/lib/**` (code and colocated `*.test.ts`), plus a placeholder `app/src/App.tsx` and `app/src/styles.css` that T4 takes over
- Depends on: T1
- Do:
  - Scaffold Vite React TS. `base` from env `BASE_PATH` (default `/`). vite-plugin-pwa: `registerType: 'prompt'`, precache the shell, manifest (name JACOB, standalone, portrait, start_url/scope relative to base), original simple icons 180/192/512 + maskable as PNG in `public/`. Apple meta tags, `viewport-fit=cover`. CSP meta tag in production builds only: `default-src 'self'; connect-src 'self' https:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'`. When env `E2E=1` at build time also allow `http://127.0.0.1:*` in connect-src.
  - npm scripts: `dev`, `build` (tsc + vite build), `test` (vitest run), `lint`, `preview`, `e2e` (playwright test). Include `@playwright/test` as devDependency (T8 writes the tests; make vitest ignore `e2e/`).
  - `lib/types.ts`, `normalize.ts`, `dates.ts` (`nowIso`, `bumpIso(old)`, `localToday`, `monthOf`), `summarize.ts`, `merge.ts`.
  - `parseEntry.ts`: `parseEntry(text) -> {item, amount} | null`. NFKC for number detection only; item keeps the typed text. The LAST number token is the amount, the remainder is the item. A number token matches `1200`, `1,200`, `12.5`, optionally with prefix `$`/`NT$` or suffix `元`/`塊`/`圓`; it must be preceded by start, whitespace, currency symbol or a CJK character, and followed by end or whitespace (after an optional suffix). So `chicken bento 90`, `90 chicken bento`, `雞腿便當90`, `雞腿便當 90元`, `7-11 coffee 45`, `coffee 2 shots 90`, `NT$1,200 shoes` parse; `7-11`, `iphone17`, `牛奶 2瓶`, `90`, `free 0`, empty return null.
  - `db.ts` (Dexie `jacob`): `entries` (indexes id, occurred_on, updated_at, dirty, status), `item_mappings` (item, dirty), `meta` (key). Local-only `dirty` 0|1, never sent.
  - `entries.ts`: `addEntry`, `updateEntry`, `deleteEntry` (tombstone), `setCategory` (confirm/change: status ok, source user, upsert user mapping, and also resolve other non-deleted pending/needs_review entries with the same normalized item). `addEntry` uses the local mapping else saves `pending`. Editing the item text without choosing a category re-runs the mapping lookup, else pending. All in Dexie transactions.
  - `api.ts` (fetch wrapper with timeout via AbortController; typed errors unauthorized/unreachable/server) and `sync.ts`: `syncNow()` single-flight; pushes dirty rows in batches of 500; after success clears `dirty` only if the row's `updated_at` is unchanged since it was sent; merges pulled rows; stores cursor, server_id, categories, `last_backup_at`; handles `full_resync` (bounded: once per run); then classifies up to 50 UNIQUE pending items one call per item, applying results only to entries still pending with that same normalized item, and pushes the results. A request that arrives while a sync is running triggers one follow-up run. `requestSync()` debounces 1.5 s.
  - `settings.ts` (server URL normalized to https origin, http allowed only for localhost/127.0.0.1; token; last payment method; all in `meta`), `backupStatus.ts` (`isStale`: last backup > 3 days ago, or never backed up and oldest entry created > 3 days ago), `exporter.ts` (JSON `{app:"jacob",version:1,exported_at,entries,item_mappings}` including tombstones; CSV of non-deleted rows with UTF-8 BOM, RFC 4180 quoting, and a `'` prefix on text cells starting with `= + - @` tab or CR; `shareOrDownload` via `navigator.canShare({files})` else anchor), `importJson(file)` validates strictly and merges using the merge rules, marking accepted rows dirty.
- Acceptance criteria:
  - In `app/`: `npm ci`, `npm run lint`, `npm test`, `npm run build`, `npm audit --audit-level=moderate` all succeed; `dist/` has a manifest, service worker and CSP; `BASE_PATH=/JACOB/ npm run build` emits `/JACOB/` asset URLs.
  - vitest (fake-indexeddb, mocked fetch) covers: every parseEntry example above; both shared fixtures; local date vs UTC; merge rules; an edit made during an in-flight sync stays dirty; full_resync re-pushes everything once; wipe then `since=null` restore; classify result ignored if the entry changed or was deleted meanwhile; server failure keeps entries pending; CSV escaping; JSON export -> wipe -> import round trip.
- Status: done

## T4: App UI
- Owns files: `app/src/App.tsx`, `app/src/styles.css`, `app/src/components/**`
- Depends on: T3
- Do:
  - Three tabs (Entries, Summary, Settings) via `useState`, bottom tab bar respecting safe areas.
  - Entries: one text box with a live parse preview (item + amount, or a hint when no amount is found), payment chip row (Cash/Card/COD, remembers last used), date defaulting to local today (re-evaluated when the app returns to the foreground on a new day), Add. Then a "Needs review" group with suggested category and one-tap confirm or change; then recent entries grouped by date with day totals, category, payment, pending marker; tap opens an edit sheet (item, amount, category, payment, date, delete with confirm). Page the list (50 + "Show more").
  - Summary: month switcher, total, per-category rows with amount, share and a plain CSS proportion bar, uncategorized shown honestly.
  - Settings: server URL, token (password field with show toggle), Save and test (runs a sync and reports the exact problem: unreachable / wrong token / OK), last backed up, Sync now, Export JSON, Export CSV, Import JSON, `navigator.storage.persist()` result, count of unsynced rows.
  - Global: stale-backup banner ("Not backed up for N days"), sync state, "Update ready" button for the service worker prompt. Sync on open, on `visibilitychange` to visible, on `online`, and after every mutation via `requestSync()`.
  - Look: a calm pocket ledger, not a dashboard template. System fonts, tabular numerals for amounts, right-aligned amount column, thin rules rather than cards and shadows. CSS variables, light: paper #F4F5F0, ink #1C2321, rule #D5D9D0, accent #0E6B5C, review #A45200; matching dark theme via `prefers-color-scheme`. Inputs >= 16px (iOS zoom), targets >= 44px, visible focus, real labels, `aria-live` for sync/save results, `prefers-reduced-motion`. Text contrast >= 4.5:1 in both themes. Plain copy in English.
- Acceptance criteria:
  - `npm run lint`, `npm test`, `npm run build` pass in `app/`.
  - No component writes to Dexie directly except through `lib/` functions (grep for `db.` writes in components); no `dangerouslySetInnerHTML`.
  - Worker drives the built app with Playwright chromium at 390x844 (throwaway script, not committed), light and dark, and looks at the screenshots: add, review, edit, delete, summary and settings work with no server configured and no horizontal scrolling.
- Status: done

## T5: CSV importer
- Owns files: `server/import_csv.py`, `server/jacob/importer.py`, `server/tests/test_importer.py`, `server/tests/fixtures/**` (synthetic; note `*.csv` is gitignored, so generate CSVs inside the tests)
- Depends on: T2
- Do:
  - CLI `python import_csv.py FILE [--dry-run] [--config PATH] [--encoding ENC] [--classify-unmapped]`; default config `../config/import.toml` (or `JACOB_IMPORT_CONFIG`), working without one. The owner's real columns are unknown, so: auto-detect columns from common English and Traditional Chinese headers (日期, 項目/品名/名稱/備註, 金額, 類別/分類, 帳戶/付款方式, 收支/類型 ...), overridable in config. If date, item or amount cannot be resolved unambiguously, stop, print the headers found and the config lines to add.
  - Encoding: utf-8-sig, then utf-16 by BOM, then cp950 (Big5); clear error otherwise. Sniff delimiter among `, ; tab`.
  - Dates: configured formats, then `YYYY-MM-DD`, `YYYY/M/D`, `YYYY.M.D`, `YYYYMMDD`, `YYYY年M月D日`, each optionally followed by a time. Never guess D/M vs M/D: require a configured format. Amounts: currency symbols, thousands separators, parentheses, minus (absolute value). Income rows skipped with a reason. If there is no type column and the file mixes positive and negative amounts, import only negatives and say so.
  - Categories: exact match to the configured list, then `category_map`; unmapped old categories make a real run stop and print a ready-to-paste `[category_map]` with best guesses, unless `--classify-unmapped`. Rows with a usable category are status ok, source import, and seed `import` mappings (most frequent category per normalized item). Remaining unique normalized items: server mapping first, then Jev once each, concurrency 10, no retries; failure -> pending; below threshold -> needs_review.
  - `dedupe_key` = sha256 of date|amount|normalized item|occurrence number within the file, so two identical purchases on one day both survive and a rerun inserts nothing. Entry id = uuid5 of the dedupe_key. A row deleted on the phone stays deleted on rerun; a row edited on the phone is not overwritten (existing key = skip).
  - All network calls finish before one `db.transaction`. Dry run makes no network calls and no writes (not even creating the DB) and prints rows read, skipped with reasons, would-call-Jev count, new mappings, category proposals.
- Acceptance criteria:
  - `cd server && uv run pytest -q tests/test_importer.py` passes covering: UTF-8 BOM and Big5 files; Chinese headers; ambiguous date refused; negatives, `NT$1,200`; two identical same-day rows; rerun inserts 0; tombstone stays; unmapped category stops; dry run leaves no DB file and makes no HTTP call; a failure mid-write rolls back everything; each unique item classified once.
  - ruff check and format clean.
- Status: done

## T6: Backup, restore and accuracy scripts
- Owns files: `server/backup.py`, `server/accuracy.py`, `server/jacob/backup.py`, `server/tests/test_backup.py`, `server/tests/test_accuracy.py`
- Depends on: T2
- Do:
  - `python backup.py run|loop|restore FILE [--yes]`. `run`: sqlite3 online backup API to a temp file, `PRAGMA integrity_check`, fsync, atomic rename to `jacob-YYYYMMDDTHHMMSSZ.db`, then prune keeping 7 daily / 4 weekly / 6 monthly (pure function `select_keep(names)`; never prune when the new backup failed; never touch files not matching the pattern). `loop`: daily at `JACOB_BACKUP_HOUR` local time, plus at start if the newest backup is older than 24 h; one failure is logged and the loop continues; exits promptly on SIGTERM. `restore`: verifies integrity, first saves the current DB as `pre-restore-*.db`, replaces it including stale `-wal`/`-shm`, and gives the restored DB a NEW `server_id` so the phone does a full re-sync; refuses without `--yes`, and says to stop the server first.
  - Backup commands must not require `JACOB_TOKEN` (the backup container does not get secrets).
  - `python accuracy.py FILE` with CSV `item,expected_category`: calls `jev.classify` directly (bypassing mappings), concurrency 5, prints item, category, confidence, mismatches, overall accuracy, and a table for thresholds 0.5-0.95 with auto-accepted share and accuracy among accepted; warns about unknown expected categories; writes nothing.
- Acceptance criteria:
  - `cd server && uv run pytest -q tests/test_backup.py tests/test_accuracy.py` passes covering: backup taken during an open write is consistent; retention; failed backup prunes nothing; restore round trip changes server_id and keeps rows; accuracy output against a mocked Jev.
  - ruff check and format clean.
- Status: done

## T7: Container and compose
- Owns files: `server/Dockerfile`, `compose.yaml`, `.env.example`, `deploy/tailscale-serve.json`, `deploy/smoke.sh`
- Depends on: T2, T5, T6
- Do:
  - Multi-stage Dockerfile (build context = repo root), bases pinned by digest, uv `--frozen --no-dev`, non-root numeric 10001:10001, no uv/pip toolchain in the final image if practical, HEALTHCHECK on `/health`, one uvicorn worker, `--no-server-header`, access log without query strings or headers. Includes `config/categories.json`, `import_csv.py`, `backup.py`, `accuracy.py`.
  - Compose services: `jacob` (no published ports), `backup` (same image, `backup.py loop`, no secrets, no network), `tailscale` (official image pinned by digest, userspace mode, `TS_SERVE_CONFIG`, `TS_AUTH_ONCE=true`, state volume, hostname from env) terminating HTTPS and proxying to `http://jacob:8787`. App services: read_only, cap_drop ALL, no-new-privileges, tmpfs /tmp, mem/cpu/pids limits, restart unless-stopped, log rotation. Data directories from `.env` (`JACOB_DATA_DIR`, `JACOB_BACKUP_HOST_DIR`), documented chown to 10001. `config/` mounted read-only so categories change without a rebuild. `image: ${JACOB_IMAGE:-jacob-server:local}` with `build:`.
  - `.env.example`: every variable, grouped required / optional, one-line comments, `change-me` placeholders, the command to generate the token (`openssl rand -hex 32`).
  - `deploy/smoke.sh`: builds the image, runs it with throwaway env and a temp data dir, checks /health, 401, a sync round trip that survives container recreation, uid 10001, a backup run, and cleans up.
- Acceptance criteria:
  - `bash deploy/smoke.sh` exits 0 on this machine.
  - `docker compose --env-file .env.example config -q` succeeds.
  - Trivy (container `aquasec/trivy`) on the built image with `--severity MEDIUM,HIGH,CRITICAL --exit-code 1` exits 0.
  - Container refuses to start with the `.env.example` placeholder token.
- Status: done

## T8: End-to-end tests
- Owns files: `app/playwright.config.ts`, `app/e2e/**`
- Depends on: T4
- Do: Playwright starts the real server (temp DB, `E2E=1` build, `JACOB_DECISIONS_URL` pointing at `tests.fake_jev`) and the built app via `vite preview`; mobile viewport; no fixed sleeps. If you find an app or server bug, do not fix it: report it precisely.
- Acceptance criteria:
  - `cd app && npm run e2e` passes on chromium covering: offline add with no server; configure server and "chicken bento 90" becomes Food; "mystery thing 50" needs review, confirm it, and typing it again is categorized with the network offline; edit and delete reach the server; wipe IndexedDB, re-enter settings, everything restored; server down -> pending, server back -> classified; wrong token message; app shell loads offline after first load; JSON export downloads and re-imports.
- Status: done

## T9: CI/CD
- Owns files: `.github/workflows/ci.yml`, `.github/dependabot.yml`, `.github/scripts/**`
- Depends on: T4, T7, T8
- Do: One workflow on PR, push to main and weekly schedule. Jobs: server (ruff, pytest, pip-audit), app (lint, test, build, `npm audit --audit-level=moderate`), e2e, image (build, smoke, Trivy MEDIUM+), gitleaks (full history, pinned version), CodeQL (python, javascript-typescript, actions), then `CI gate` that fails unless all succeeded (including skipped/cancelled). Only after the gate and only on push to main: deploy `app/dist` to GitHub Pages (`BASE_PATH` from configure-pages) and push the image to `ghcr.io/<owner lowercased>/jacob-server` tagged by commit SHA, writing the digest to the job summary. Top-level `permissions: contents: read`, widened per job; every action pinned to a full commit SHA with a version comment (resolve real SHAs with `git ls-remote`); `persist-credentials: false`; no untrusted `${{ }}` interpolation in `run`. Dependabot weekly for npm, uv, docker, docker-compose, github-actions.
- Acceptance criteria:
  - `actionlint` (docker image `rhysd/actionlint`) passes. No `uses:` without a 40-hex SHA, and each SHA was confirmed to exist upstream.
  - Every command the workflow runs also works locally where it can (list which were run).
- Status: done

## T10: Documentation
- Owns files: `README.md`, `knowledge/README.md`, `knowledge/{architecture,sync,security,operations,setup}.md`
- Depends on: T7, T8, T9
- Do: README short: what it is, layout, dev commands, link to setup. `knowledge/setup.md`: the owner's exact remaining steps in order (fill `.env`; Tailscale MagicDNS/HTTPS + auth key; data directories; `docker compose up -d`; GitHub repo, Pages source = GitHub Actions, branch protection on `CI gate`; Safari install; in-app settings; old CSV import; accuracy/threshold), each with a check. `security.md`: threat model, including: a `*.github.io` origin is shared by ALL of that account's Pages sites, so any of them can read JACOB's IndexedDB and token (a custom domain fixes it); Tailscale certificates publish the hostname in Certificate Transparency logs; item text goes to OpenRouter; set a credit limit on the key. `operations.md`: backup, restore drill, upgrade by digest, rollback, token rotation; state that off-box backup is not built. An "Unverified" section: real Jev calls and Chinese accuracy, live Tailscale HTTPS, a real iPhone, first GitHub Actions run, the owner's real CSV.
- Acceptance criteria:
  - Every command, path, env var and script named in the docs exists in the repo; unverified items are labelled as such; no claim in the docs contradicts the code.
- Status: done

## T3-fix: Sync hardening (from verification)
- Owns files: `app/src/lib/sync.ts`, `app/src/lib/sync.test.ts`, `app/src/lib/testing.ts`
- Depends on: T3
- Do: (a) when a second `full_resync` arrives in one run and is refused, do not store its `server_id`/cursor, so the next run resyncs; (b) classification must not delay backups: stop the loop when another sync was requested meanwhile, and after 3 consecutive failures; pick pending items in random order so a few that always fail cannot starve the rest; (c) test that a classification result never overwrites a local `user` mapping.
- Acceptance criteria:
  - Lint, tests and build pass; each new test fails when its rule is removed.
- Status: done

## T6-fix: Real integrity test (from verification)
- Owns files: `server/tests/test_backup.py`
- Depends on: T6
- Do: test backup and restore against a genuinely corrupted database, without mocking `_verify`.
- Acceptance criteria:
  - Tests pass; removing `PRAGMA integrity_check` from `server/jacob/backup.py` makes one fail.
- Status: done
