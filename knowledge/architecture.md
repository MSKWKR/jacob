# Architecture

```
iPhone PWA                         Docker host
  React + Dexie/IndexedDB   --->   tailscale (HTTPS :443) -> jacob:8787 (FastAPI) -> OpenRouter (Jev)
  works offline            Tailscale                          |  SQLite (WAL)
                                                one SQLite DB per ledger -> per-ledger backups
```

The server also serves the built app (`JACOB_APP_DIR`, set in the image), so app and API share one address and the
app never needs to know it.

## App (`app/src/`)

- `lib/`: data logic, including entries, sync, export, and the installation's paired ledger in IndexedDB.
- `components/`: the Entries, Summary and Settings tabs. They write only through `lib/`.
- The last number in the typed text is the amount; the rest is the item.

### Look

The app is a lunchbox: a yellow lid holding each tab's main action, and compartments that share a thin wall. The
Summary box (`Lunchbox.tsx`, `lib/treemap.ts`) sizes each category by its share of the month; the list below it has
the exact figures. Colours, light and dark, are variables at the top of `styles.css`. Category colours and icons are
in `categoryStyle.ts`: related categories share a hue, so an icon or a name always goes with the colour. The font
(Gabarito) ships with the app and works offline; Chinese uses the phone's own font.

## Server (`server/`)

| File | Role |
|---|---|
| `jacob/main.py`, `jacob/auth.py`, `jacob/webapp.py` | Routes; token, origin and size guard; the app's files |
| `jacob/sync.py`, `jacob/db.py`, `jacob/models.py` | Merge rules and the only write paths; schema; validation |
| `jacob/classify.py`, `jacob/jev.py` | Classification order; the only code that knows OpenRouter |
| `import_csv.py`, `backup.py`, `accuracy.py` | Command line tools |

API routes include `GET /health`, `POST /api/v1/session`, `POST /api/v1/sync`, `POST /api/v1/classify` and
`GET /api/v1/summary?month=YYYY-MM`. Pairing uses the device code to find its ledger. The other API routes
require the code and the matching `X-Jacob-Ledger` header. Each storage operation uses the authenticated ledger.

## Classification

1. The phone looks up the normalized item in its own mappings. Found: done, no network.
2. Otherwise the entry is `pending`. At sync, the phone asks the server, one call per distinct item, at most 50 per
   run, in random order. A run stops after 3 failures in a row (a `pending` answer counts), at once if the server
   cannot be reached or rejects the request, or as soon as a new sync is requested; the next sync continues.
3. The server checks its mappings, then asks Jev once (no retries).
4. Confidence at or above `JACOB_CONFIDENCE_THRESHOLD`: `ok`, and remembered. Below: `needs_review` with a
   suggestion. Failure or no key: stays `pending`, tried again at a later sync.
5. When you confirm or change a category, that choice is remembered and beats the model.

A mapping whose category is no longer configured is ignored.

## Configuration

- Environment variables: [`.env.example`](../.env.example). `compose.yaml` fixes the paths inside the containers.
- [`config/categories.json`](../config/categories.json): categories, on both sides.
- `config/import.toml`: importer only, gitignored, copied from
  [`config/import.example.toml`](../config/import.example.toml).
