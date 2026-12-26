# Security

Tailscale controls access to the production UI and API. Both are served on the private Tailscale address, with Funnel off and no host ports published. Each verified Firebase account with access gets a private ledger isolated by its Firebase UID. The TrueNAS administrator is trusted with the database, backups and runtime configuration.

## Production data

- The server verifies Firebase RS256 ID tokens cryptographically against Google's public JWKS (`iss`, `aud`, `exp`, `iat`, `sub`, and `email_verified === true`) before reading the request body. Unverified emails receive HTTP 403 and cannot create a ledger or access data.
- Each Firebase UID maps deterministically to a filesystem-safe ledger ID (`u-<sha256-prefix>`). Every authenticated data request also carries the ledger the device is signed into; the server rejects a mismatch and opens only the authenticated user's database.
- Entries, tombstones, sync cursors, duplicate-import keys and remembered categories are stored per ledger. Individual backups include the ledger ID, so a restore refuses another ledger's backup.
- After signing in and verifying online, the home screen app stores that ledger's entries and Firebase refresh token in IndexedDB. Browser access to this storage can expose spending history and credentials. Signing out clears local entries and tokens. For a lost device, revoke its Tailscale access and disable the Firebase account or revoke its refresh tokens. The JACOB server checks ID token signatures and expiration. Firebase-issued ID tokens can remain valid until expiry after Firebase revocation.
- The server defaults to 16 ledgers and limits each database to 64 MiB of SQLite pages. An existing larger ledger stays accessible without growing beyond its existing page count via the API. The limit covers the main database. Backups and SQLite journal files need separate space on the data and backup datasets.
- Controllers validate requests, cap sync bodies at 5 MiB, limit sync and session writes per account, and reject requests from other browser origins. The app's static assets, health route, and public Firebase web config route contain no ledger data. Application logs omit tokens, emails, item text and query strings.
- The JACOB and backup containers run read-only, with capabilities dropped, as uid 10001. The backup container has no network or API credentials. Protect the host dataset and filled-in TrueNAS YAML as you would the ledgers.
- Optional Jev requests send item text and amount to OpenRouter. Daily per-ledger and global counters persist across restarts. Upstream attempts count toward both limits, including when the provider may have accepted a request that timed out locally. Use a dedicated OpenRouter key with a credit limit.
- Speech uses the browser or OS's recognition service, which may process audio in the cloud. JACOB receives the transcript as an editable draft and saves it when the user adds the expense.

## Release and public demo

CI runs server and frontend checks, browser tests, an image smoke test, code scanning and dependency and image audits. CI publishes the production image to Docker Hub from `main` after the gate passes.

The GitHub Pages build uses an in-browser demo with sample purchases and separate storage. Its content security policy disallows API connections. Publish only the demo build on Pages. Keep all real spending data, Tailscale enrollment keys and API keys off the demo site.
