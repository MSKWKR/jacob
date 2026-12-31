# Architecture

```
iPhone PWA                         Docker host
  React + Dexie/IndexedDB   --->   tailscale (HTTPS :443) -> jacob:8787 (FastAPI) -> OpenRouter (Jev and vision)
  works offline            Tailscale                          |  SQLite (WAL)
                                                one SQLite DB per ledger -> per-ledger backups
```

The server also serves the built app (`JACOB_APP_DIR`, set in the image), so app and API share one address and the
app never needs to know it.

## App (`app/src/`)

- `lib/`: data logic, including entries, sync, export, and the installation's signed-in ledger in IndexedDB.
- `components/`: the Entries (with a side-by-side desktop `Dashboard`), Summary and Settings views. They write only through `lib/`.
- The last number in the typed text is the amount; the rest is the item.

### Look

The app is a lunchbox: an accent lid holding each tab's main action, and compartments that share a thin wall. On
the Entries tab, `SpendingCard.tsx` pairs the monthly total and Summary shortcut with a quiet stat strip showing
today's spend, elapsed daily average, and the percentage change against the matching period of the previous month.
On desktop, `Dashboard.tsx` pairs the entry form and ledger with a monthly category breakdown ring. The Summary box
(`Lunchbox.tsx`, `lib/treemap.ts`) sizes each category by its share of the month; the list below it has the exact
figures. Base light and dark colours are variables at the top of `styles.css`, and selectable colour palettes live in
`colorThemes.css` and `lib/colorThemes.ts`. Category colours and icons are in `categoryStyle.ts`. An icon or a name
always goes with the colour. The font (Gabarito) ships with the app and works offline; Chinese uses the phone's own
font.

## Server (`server/`)

| File | Role |
|---|---|
| `jacob/main.py`, `jacob/auth.py`, `jacob/firebase_auth.py`, `jacob/webapp.py` | Routes; origin, size, rate and Firebase JWKS guards; the app's files |
| `jacob/sync.py`, `jacob/db.py`, `jacob/models.py` | Merge rules and the only write paths; schema; validation |
| `jacob/classify.py`, `jacob/jev.py`, `jacob/photo.py`, `jacob/budget.py` | Category lookup, Jev decisions, photo identification and daily AI budgets |
| `jacob/model_input.py`, `jacob/openrouter.py` | Item screening and bounded provider requests |
| `import_csv.py`, `backup.py`, `accuracy.py` | Command line tools |

The health check and Firebase web configuration are public. A verified Firebase ID token establishes
the ledger at `POST /api/v1/session`. Sync, classification, photo identification and monthly summary
also require the matching `X-Jacob-Ledger` header. See [security and AI controls](security.md).

## Classification

1. The phone looks up the normalized item in its own mappings. Found: done, no network.
2. Otherwise the entry is `pending`. At sync, the phone asks the server, one call per distinct item, at most 50 per
   run, in random order. A run stops after 3 failures in a row (a `pending` answer counts), at once if the server
   cannot be reached or rejects the request, or as soon as a new sync is requested; the next sync continues.
3. The server checks its mappings, then screens the item. Filtered items get `needs_review` with
   no category and no upstream call. The person can set a category from the entry editor.
4. Otherwise the server asks Jev once. A valid answer gets `ok` and is remembered regardless of
   confidence. The server still validates the legacy `JACOB_CONFIDENCE_THRESHOLD` setting at startup.
   It has no effect on classification. Failure or no key leaves the entry `pending` for a later sync.
5. When you confirm or change a category, that choice is remembered and beats the model.

A mapping whose category is no longer configured is ignored. Monthly summaries count these expenses as
uncategorized and retain the original category on each stored row.

## Configuration

- Environment variables: [`.env.example`](../.env.example). `compose.yaml` fixes the paths inside the containers.
- [`config/categories.json`](../config/categories.json): categories, on both sides.
- `config/import.toml`: importer only, gitignored, copied from
  [`config/import.example.toml`](../config/import.example.toml).
