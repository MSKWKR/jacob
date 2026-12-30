# Security

Tailscale controls access to the production UI and API over a private address, with Funnel disabled and no host ports published. Each verified Firebase account with access gets an isolated SQLite ledger keyed by its Firebase UID. The host administrator is trusted with databases, backups, and runtime configuration.

## Access and data isolation

- **Authentication:** The server verifies Firebase RS256 ID tokens against Google's public JWKS (`iss`, `aud`, `exp`, `iat`, `sub`, and `email_verified`) before reading request bodies. Key refresh fails closed (HTTP 503), and unverified emails are rejected (HTTP 403).
- **Ledger isolation:** Each Firebase UID maps deterministically to its own database file. Authenticated data requests must also send a matching `X-Jacob-Ledger` header; mismatches are rejected. Backups record their ledger ID so restore refuses cross-ledger files.
- **Device storage:** After online sign-in, the PWA stores that ledger's entries and Firebase refresh token in IndexedDB. Signing out clears local data and tokens. For a lost device, revoke its Tailscale access and disable or revoke the Firebase account.
- **Boundaries and logging:** Sync payloads, ledger counts, and database sizes are bounded; cross-origin browser requests are rejected; application logs omit tokens, emails, item text, and query strings. App and backup containers run non-root with read-only filesystems and dropped capabilities, and the backup container has no network or API credentials.

## Jev and photo identification

AI routes enforce server-side checks even if called directly. Neither model receives the ledger, auth tokens, conversation history, or tools, and user input cannot choose the model, endpoint, or category list.

- **Classification (Jev):** On a local mapping miss, Jev receives only the normalized item label, optional amount, and configured categories, returning a single configured category and confidence. Labels are screened locally before classification; flagged items stay in the ledger for manual categorization.
- **Photo identification:** Uploads are size- and dimension-bounded, decoded and re-encoded as stripped JPEGs without saving to disk, and sent with OpenRouter data collection set to `deny`. The model returns only a short editable item-name suggestion. Avoid photographing sensitive documents or personal details.
- **Voice input:** Speech recognition uses the browser or OS service and produces an editable draft before saving.

## Operational controls

- Restrict Tailscale access and keep Funnel off. Any reachable user with a verified account in the configured Firebase project can create a ledger up to the server limit and share the AI budget.
- Per-account and worker-wide concurrency, rate, and persistent daily budget limits run before request bodies are read; excess requests receive HTTP 429.
- Set `JACOB_PHOTO_GLOBAL_DAILY_LIMIT=0` or `JACOB_CLASSIFY_GLOBAL_DAILY_LIMIT=0` to disable either feature, or leave `JACOB_OPENROUTER_API_KEY` unset to disable both. Use a dedicated OpenRouter key with a credit cap.
- Keep `JACOB_ALLOW_CUSTOM_ENDPOINTS` off in production.

## Public demo

The GitHub Pages build runs an in-browser demo with synthetic data, separate storage, and a Content Security Policy that disallows API connections. Publish only the demo build to Pages, and keep real data, Tailscale keys, and API keys off the demo repository.
