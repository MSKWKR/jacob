# Security

Each person has a private ledger and each device has its own code. The TrueNAS administrator is trusted with the database, backups and runtime configuration. The production UI and API are served on the private Tailscale address, with Funnel off and no host ports published.

## Production data

- A device code resolves to one ledger. Each authenticated data request also carries the ledger the phone was paired with. The server rejects a mismatch before reading the request body. It opens only the authenticated ledger's database.
- Entries, tombstones, sync cursors, duplicate-import keys and remembered categories are stored per ledger. Individual backups include the ledger ID, so a restore refuses another ledger's backup.
- After pairing online, the home screen app stores that ledger's entries and its device code in IndexedDB. It can work offline. Replacing a code checks that the new code belongs to the same ledger. A lost device's local copy remains on that device after revoking its server access.
- Controllers validate requests, cap bodies at 5 MB and reject requests from other browser origins. The app's static assets and health route contain no ledger data. The application logs omit codes, item text and query strings.
- The JACOB and backup containers run read-only, with capabilities dropped, as uid 10001. The backup container has no network or device credentials. Protect the host dataset and filled-in TrueNAS YAML as you would the ledgers.
- Optional Jev requests send item text and amount to OpenRouter. The server limits model calls per ledger per UTC day. Use a dedicated OpenRouter key with a credit limit.
- Speech uses the browser or OS's recognition service. JACOB receives the transcript as an editable draft and saves it when the user adds the expense.

## Release and public demo

CI runs server and frontend checks, browser tests, an image smoke test, code scanning and dependency and image audits. CI publishes the production image to Docker Hub from `main` after the gate passes.

The GitHub Pages build uses an in-browser demo with sample purchases and separate storage. Its content security policy disallows API connections. Publish only the demo build on Pages. Keep all real spending data, device codes, Tailscale enrollment keys and API keys off the demo site.
