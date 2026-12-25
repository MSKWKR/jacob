# JACOB

**J**ev **A**PI **C**ategorized **O**riented **B**ookkeeping.

A single-user bookkeeping app for one iPhone. Type `chicken bento 90`; it is saved with a category.

- The app is a local-first PWA. It works offline.
- The server (FastAPI + SQLite) runs at home behind Tailscale and also serves the app, so nothing is public. It is
  the second copy of your data and the only place that holds the OpenRouter key.
- Categories come from your earlier choices, or from the Jev decision model.

**To run it, follow [knowledge/setup.md](knowledge/setup.md).** Other docs: [knowledge/](knowledge/README.md).

## Layout

| Path | Content |
|---|---|
| `app/` | Vite + React + TypeScript PWA |
| `server/` | API, CSV importer, backup and accuracy scripts |
| `config/` | `categories.json`, `import.example.toml` |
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
export JACOB_TOKEN=$(openssl rand -hex 32)
echo "$JACOB_TOKEN"
uv run uvicorn --factory jacob.main:create_app
```

```sh
# app, from app/
npm ci
npm run dev          # http://localhost:5173, passes /api on to the server above
npm run lint
npm test
npm run build        # then: npm run preview
npx playwright install chromium
npm run e2e          # starts its own server and a fake Jev
```

```sh
# from the repo root
bash deploy/smoke.sh                               # builds and exercises the image
python3 -I .github/scripts/check_pins.py           # actions pinned to commits
python3 -B .github/scripts/test_check_sarif.py
```
