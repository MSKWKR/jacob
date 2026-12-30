# Coding Standards

Conventions for JACOB (`server/`, `app/`, `shared/`, and CI). For architecture, sync protocol, and threat model details, see [`knowledge/architecture.md`](knowledge/architecture.md), [`knowledge/sync.md`](knowledge/sync.md), and [`knowledge/security.md`](knowledge/security.md).

## Enforced by tooling (do not duplicate in review)

The shared `.editorconfig` sets editor defaults (UTF-8, LF, 2 spaces, 4 for Python). CI checks Python formatting and import order with Ruff. Other file types have no general formatting check.

The following automated checks run in CI.

- **Server**: `ruff check` (`E`, `F`, `I`, `B`, `UP`, `S`), `ruff format --check` (line length 100, Python 3.12+), `pytest` (warnings treated as errors), `pip-audit`.
- **App**: `eslint` (`recommended`, `typescript-eslint`, `react-hooks`), `tsc -b` (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`), `tsc -p e2e`, `vitest`, `npm audit`.
- **CI / Security**: `actionlint`, `.github/scripts/check_pins.py`, Gitleaks, CodeQL, Trivy.

## Architecture and write boundaries

- **Components never touch storage or the network directly.** Files in `app/src/components/` read and write only through `app/src/lib/` (never import Dexie `db` or call `fetch` directly from a component).
- **Single server write path for ledger rows.** Entries and item mappings are written only through `sync.upsert_entry` and `sync.upsert_mapping` in `server/jacob/sync.py`, always inside `db.transaction(conn)` (`BEGIN IMMEDIATE` on an autocommit connection).
- **Verify ledger identity on every DB open.** Any server path opening a ledger database must call `db.check_ledger(conn, ledger)` before reading or writing.
- **1:1 wire schema across layers.** Field names in `server/jacob/models.py`, SQLite columns in `server/jacob/db.py`, and TypeScript wire types in `app/src/lib/types.ts` must stay identical. Local-only IndexedDB fields (such as `dirty`) belong on `StoredEntry`/`StoredMapping`, never on wire types.

## Cross-language parity (Python and TypeScript)

- **Shared contracts stay byte-for-byte consistent.** Item normalization (`server/jacob/normalize.py` and `app/src/lib/normalize.ts`), monthly summaries (`server/jacob/summary.py` and `app/src/lib/summarize.ts`), validation limits (`server/jacob/models.py` and `app/src/lib/validate.ts`), and timestamp/merge rules must behave identically on both sides.
- **Update shared fixtures on behavior changes.** Any change to normalization, rounding, or summary ordering must add or update cases in `shared/normalize_cases.json` or `shared/summary_cases.json` so both `pytest` and `vitest` enforce parity.
- **Avoid runtime-divergent primitives.**
  - Never use bare `\s` for normalization (Python and JS define it differently); use the explicit shared whitespace class.
  - Round currency half-up (`math.floor(x * 100 + 0.5) / 100` in Python, `Math.round(x * 100) / 100` in JS), not Python's half-even `round()`.
  - Sort summary tie-breakers by Unicode code point, not locale collation or UTF-16 code units.
  - Reject year `0000` and non-canonical `24:00:00` timestamps; format UTC timestamps as `YYYY-MM-DDTHH:MM:SS.mmmZ`.

## Offline-first sync and data integrity

- **Tombstones, never hard deletes.** Deleting an entry sets `deleted = 1`, bumps `updated_at`, and marks `dirty = 1` so deletes propagate across devices.
- **Monotonic timestamps and dirty tracking.** Every row edit computes `updated_at` via `bump_iso` / `bumpIso` (`max(now, old + 1ms)`). Local edits made while a sync request is in flight must stay `dirty = 1`.
- **Preserve merge semantics.** Entries merge by strictly newer `updated_at` (a tie keeps the stored row). Item mappings prefer `source == "user"` over non-user regardless of time, then strictly newer `updated_at`.
- **Ignore retired categories gracefully.** Lookups and summaries must ignore categories no longer in `config/categories.json` rather than crashing or reassigning them silently.

## Security, privacy, and untrusted I/O

- **Fail closed before reading request bodies.** Protected routes rely on `Guard` (`server/jacob/auth.py`) to check same-origin, verify the Firebase RS256 ID token (with `email_verified === true`), enforce `X-Jacob-Ledger`, and apply per-UID rate/concurrency limits before reading the body. Never add a route under `/api/` to `_PUBLIC_API` unless it exposes zero ledger data.
- **Never leak user data or secrets in logs or responses.**
  - Server logs and error responses must never include tokens, emails, item text, query strings, raw request payloads, or tracebacks that might quote them.
  - Validation errors return only `type`, `loc`, and `msg` (never echoed `input`).
  - Frontend `ApiError` messages (`app/src/lib/api.ts`) must never quote raw `fetch` errors or headers.
- **Strict boundary validation.** Use Pydantic `strict=True` and `allow_inf_nan=False` for numeric and boolean wire fields, reject lone UTF-8 surrogates, and enforce explicit max lengths and row caps. Mirror these bounds in `app/src/lib/validate.ts`.
- **Constrain LLM and photo boundaries.**
  - Screen item text through `server/jacob/model_input.py` before calling Jev.
  - Route all upstream model requests through `server/jacob/openrouter.py` (`request_answer`: bounded reply bytes, `follow_redirects=False`, `Accept-Encoding: identity`, explicit timeout).
  - Validate model outputs strictly (configured category names only; vision replies must be exact `{sure: bool, name: str}` with no coercion or extra fields).
  - Re-encode uploaded photos server-side within size/dimension limits, strip metadata, and never persist uploaded images to disk.
- **Parameterized SQL only.** Never interpolate untrusted values into SQL strings. Dynamic column/placeholder lists are permitted only when derived strictly from validated model fields or `len(categories)`, with an inline comment explaining why if `# noqa: S608` is required.

## Server (Python)

- **Keep blocking I/O off the event loop.** Route handlers that only touch SQLite should be plain `def` functions (FastAPI runs them in its threadpool). Inside `async def` handlers, offload blocking calls (`_ledger`, `photo.prepare_jpeg`, SQLite work) with `run_in_threadpool`.
- **Explicit resource cleanup.** Wrap every `db.connect(...)` call in `contextlib.closing(...)`, reuse the lifespan `httpx.AsyncClient` (`request.app.state.http`), and keep file creation under `os.umask(0o077)`.
- **Targeted error handling.** Translate expected startup/filesystem/config failures into `ConfigError` (`from None` to omit noisy low-level frames). Let unexpected request exceptions reach `Guard`'s sanitized 500 handler rather than catching and hiding them.

## App (React / TypeScript)

- **Bilingual UI copy.** Every user-facing string (labels, placeholders, errors, `aria-label`, `title`, screen-reader status text) must go through `t(english, traditionalChinese)` in `app/src/lib/locale.ts`.
- **Keep `jacob-demo` parity.** UI and app changes are tested on the [`MSKWKR/jacob-demo`](https://github.com/MSKWKR/jacob-demo) GitHub Pages site first. Any new API route or user-facing flow must work in `npm run build:demo` (via `app/src/lib/demo.ts` under `import.meta.env.MODE === 'demo'` and `app/src/demo/DemoApp.tsx`) with zero network requests, separate demo storage, and no real keys or spending data.
- **Accessible, restrained motion.** Use the shared GSAP exports in `app/src/lib/motion.ts` (`useGSAP` scoped to a ref, `MOTION` easings, interactive transitions under 300ms, `clearProps` when done) and skip animations whenever `prefersReducedMotion()` is true.
- **Mobile and IME hygiene.** Guard `Enter` form submission against IME composition (`isComposing || keyCode === 229`). Abort in-flight requests, revoke `URL.createObjectURL` handles on cleanup/cancel, and use a turn/epoch counter to ignore stale async responses.
- **Design tokens and non-color cues.** Define theme colors as CSS custom properties at the top of `app/src/styles.css` (light and dark) and selectable palettes in `app/src/colorThemes.css` paired with `app/src/lib/colorThemes.ts`. Keep category colors and icons paired in `app/src/components/categoryStyle.ts` — never convey category by color alone.

## Testing and CI

- **Tests must be offline and deterministic.** Never call real Firebase, OpenRouter, or Jev in automated tests; use the repo's fakes (`server/tests/fake_firebase.py`, `respx`, `fake-indexeddb`, `app/src/lib/demo.ts`).
- **Keep test locations consistent.** Server tests live in `server/tests/test_<module>.py`, frontend unit tests live next to their module as `*.test.ts`, cross-stack parity cases live in `shared/*.json`, and Playwright flows live in `app/e2e/*.spec.ts`.
- **Stage and verify on `jacob-demo` first.** Before releasing frontend or user-facing changes to production, verify `npm run build:demo` (from `app/test-results/demo/` or CI's `pages-demo` artifact, including `.nojekyll`) on the `MSKWKR/jacob-demo` GitHub Pages deployment. Publish only the `--mode demo` build there—never real spending data, Tailscale keys, or API keys.
- **Pin CI supply chain.** Pin third-party GitHub Actions to full commit SHAs and container tool images to `@sha256:` digests.

## Intentional tradeoffs (code-review baseline overrides)

These patterns are deliberate in JACOB and should **not** be flagged as code smells during review:

- **Flat modules over indirection layers.** Direct SQL in `sync.py`/`db.py` and plain functions in `app/src/lib/` are preferred over repository/service classes or speculative abstractions.
- **Plain primitives on frontend wire DTOs.** `app/src/lib/types.ts` uses plain `string` and `number` for dates, timestamps, UUIDs, and amounts so rows match JSON and Dexie directly; validation happens at boundaries (`validate.ts` and `models.py`). Do not flag this as *Primitive Obsession*.
- **Inline bilingual `t(en, zh)` calls.** Colocated strings are intentional for a two-language app; do not extract them into translation-key indirection tables unless a third locale is added.
- **Small mirrored helpers across Python and TypeScript.** Because `server/` and `app/` are separate runtimes, mirroring small pure functions and limits (verified by `shared/*.json`) is preferred over code generation. Do not flag cross-runtime mirroring as *Duplicated Code*.
