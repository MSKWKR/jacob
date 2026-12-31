# JACOB

Offline-first bilingual (繁體中文 / English) family expense tracker: `app/` (React + TypeScript + Dexie PWA), `server/` (FastAPI + per-ledger SQLite + OpenRouter Jev/vision), `shared/` (cross-runtime JSON parity fixtures).

## Read on demand

- **Standards** — read [`CODING_STANDARDS.md`](CODING_STANDARDS.md) before writing or reviewing code (write boundaries, Python/TS parity, security rules, UI/motion/bilingual rules, and review smell overrides).
- **Architecture** — read [`knowledge/architecture.md`](knowledge/architecture.md) when changing component layout, classification flow, or the lunchbox UI structure.
- **Sync** — read [`knowledge/sync.md`](knowledge/sync.md) when changing sync, cursors, merge rules, tombstones, or timestamps.
- **Security** — read [`knowledge/security.md`](knowledge/security.md) when changing auth, ledger isolation, rate limits, LLM/photo I/O, or deployment controls.
- **Operations** — read [`knowledge/operations.md`](knowledge/operations.md) when changing backups, restore, TrueNAS release digests, or category config.

Treat `PLAN.md`, `knowledge/original-plan.md`, and `handoff.md` as historical records, and treat `truenas.yaml`, `RUNNING.md`, `config/import.toml`, and `.env` as local deployment files kept out of commits and diffs.

## Workflow

- **Branches**: `main` is protected. Develop on a branch and merge through a pull request after `CI gate` passes.
- **App versioning (`vX.Y.Z`)**: Tracked in `app/package.json` and `app/package-lock.json` (displayed in Settings). Bump on user-facing or functional changes and skip docs, CI, and dependency-only updates: increment `X` for breaking changes without backwards compatibility (e.g., schema changes or a rewrite in another language), `Y` for added features, and `Z` for fixes or tweaks. Increment only the target segment and keep lower segments as-is (e.g., `1.2.1` → `1.3.1`).
- **Demo staging (`jacob-demo`)**: Stage and verify frontend and user-facing changes on the [`MSKWKR/jacob-demo`](https://github.com/MSKWKR/jacob-demo) GitHub Pages site (`https://mskwkr.github.io/jacob-demo/`) before shipping to production. Publish only the `--mode demo` build (`app/test-results/demo/` or CI's `pages-demo` artifact, including `.nojekyll`), keeping real spending data, Tailscale keys, and API keys off the demo repo.

## Verification

Run the checks that cover the touched area before reporting done:

- **Server (`server/`)**: `uv run ruff check . && uv run ruff format --check . && uv run pytest -q`
- **App (`app/`)**: `npm run lint && npm test && npm run build && npm run build:demo`
- **E2E (`app/`)**: `npx tsc -p e2e && npm run e2e` (`npm run build` skips `e2e/` type-checking; `e2e` starts its own local server and fake Jev)
- **CI scripts (root)**: `python3 -I .github/scripts/check_pins.py && python3 -B .github/scripts/test_check_pins.py && python3 -B .github/scripts/test_check_sarif.py`
- **Container (root, when Docker/packaging changes)**: `bash deploy/smoke.sh`

## High-risk invariants

- **Cross-runtime parity**: Keep normalization, summary rounding/sorting, timestamps, and validation limits identical between `server/jacob/` and `app/src/lib/`, and update `shared/*.json` on any behavior change.
- **Demo mode completeness**: Mirror every new frontend API route in `app/src/lib/demo.ts` under `import.meta.env.MODE === 'demo'` so `build:demo` runs with zero network calls.
- **Privacy in logs and errors**: Keep tokens, emails, item text, raw request bodies, and raw `fetch` errors out of server logs and HTTP/UI error messages.
- **Offline tests**: Keep automated tests independent of live Firebase, OpenRouter, or Jev using the repo fakes (`server/tests/fake_firebase.py`, `respx`, `fake-indexeddb`, `app/src/lib/demo.ts`).
