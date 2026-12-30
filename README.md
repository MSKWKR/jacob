# JACOB

**J**ev **A**PI **C**ategorized **O**riented **B**ookkeeping.

A bookkeeping app for a family, with a private ledger for each person. Type `雞腿便當９０元` to add an expense.

- The app supports 繁體中文 and English, light/dark mode with selectable color themes, voice and photo item input, and in-app JSON/CSV import. Once signed in, the PWA works offline.
- The server (FastAPI + SQLite) runs at home behind Tailscale and also serves the app, so nothing is public. It is
  the second copy of each ledger and the only place that holds the optional OpenRouter key.
- Categories come from your earlier choices, or from the Jev decision model.

Install on TrueNAS using the [YAML template](deploy/truenas.example.yaml) and [setup steps](knowledge/setup.md).

## Layout

| Path | Content |
|---|---|
| `app/` | Vite + React + TypeScript PWA |
| `server/` | API, CSV importer, backup and accuracy scripts |
| `config/` | `categories.json`, `import.example.toml` |
| `knowledge/` | Setup, operations, security, architecture and sync docs |
| `shared/` | Test cases both sides must pass |
| `compose.yaml`, `deploy/` | Deployment and smoke test |
| `.github/` | CI/CD and Dependabot |
| `PLAN.md`, `knowledge/original-plan.md` | Planning records, not documentation |

## Development

Needs Python 3.12+ with [uv](https://docs.astral.sh/uv/), Node 22.12+, and Docker for the image.

```sh
# server, from server/
uv sync --frozen
uv run pytest -q
uv run ruff check .
uv run ruff format --check .
uv run pip-audit

# run it on http://localhost:8000
export JACOB_FIREBASE_PROJECT_ID=your-firebase-project-id
export JACOB_FIREBASE_API_KEY=your-firebase-web-api-key
uv run uvicorn --factory jacob.main:create_app
```

```sh
# app, from app/
npm ci
npm run dev          # http://localhost:5173, passes /api on to the server above
npm run lint
npm test
npm run build        # then: npm run preview
npm run build:demo   # static Pages demo in app/test-results/demo
npx playwright install chromium
npx tsc -p e2e       # npm run build skips e2e/ type-checking
npm run e2e          # starts its own server and a fake Jev
```

```sh
# from the repo root
bash deploy/smoke.sh                               # builds and exercises the image
python3 -I .github/scripts/check_pins.py           # actions pinned to commits
python3 -B .github/scripts/test_check_pins.py
python3 -B .github/scripts/test_check_sarif.py
```

## GitHub Pages demo

Try [JACOB Demo](https://mskwkr.github.io/jacob-demo/). The site publishes from `main` in the
[demo repository](https://github.com/MSKWKR/jacob-demo).

Publish the contents of `app/test-results/demo/` or the CI `pages-demo` artifact to the demo repository.
Both builds include an empty `.nojekyll` file. The demo opens with sample expenses,
stores changes in the demo browser only, and uses an in-browser API stand-in. The production image is served by TrueNAS.
