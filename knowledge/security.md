# Security

Tailscale controls access to the production UI and API. Both are served on the private Tailscale address, with Funnel off and no host ports published. Each verified Firebase account with access gets a private ledger isolated by its Firebase UID. The TrueNAS administrator is trusted with the database, backups and runtime configuration.

## Local review on 2026-12-28

Reviewed the application and deployment templates at `20431af` and verified the changes locally. The review used synthetic ledger data, local Firebase signing keys and simulated OpenRouter responses. It did not exercise the live deployment or measure real models' resistance to prompts.

| Area | Finding | Resolution or remaining exposure |
|---|---|---|
| Photos | The API checked JPEG markers and relied on the browser for resizing and metadata removal. | The server now decodes and re-encodes bounded JPEGs. Visible sensitive data still reaches the vision provider. |
| Model input and output | Free-form labels and image-derived suggestions could carry instructions into Jev. The vision parser accepted coerced fields. | Both paths now screen labels. Strict photo responses and manual review limit the effect of invalid suggestions. |
| Resource use | Provider concurrency limits started after body processing. Response size was unbounded. | Admission limits now precede body reads. Bounded reply handling complements existing timeouts and daily budgets. |
| Authentication | An unsuccessful signing key refresh could leave expired cached keys in use. | The verifier now fails closed and limits refresh attempts. See [Firebase's key refresh guidance](https://firebase.google.com/docs/auth/admin/verify-id-tokens). |
| Shared access | All reachable, verified project accounts share finite ledger slots and AI budgets. | Restrict tailnet membership and access rules. This deployment assumes trusted family users. |

Verification passed for 393 server tests, 169 frontend tests, 30 browser tests, the production build and the Docker smoke test. Gitleaks found no secrets in 73 commits. The Python and npm dependency audits reported no known issues. Trivy reported no medium, high or critical findings in the locally built server image. These results apply to the reviewed versions and available advisory data.

## Production data

- The server verifies Firebase RS256 ID tokens cryptographically against Google's public JWKS (`iss`, `aud`, `exp`, `iat`, `sub`, and `email_verified === true`) before reading the request body. When the signing key cache expires and Google cannot supply fresh keys, protected requests return HTTP 503 until refresh succeeds. Unverified emails receive HTTP 403 and cannot create a ledger or access data.
- Each Firebase UID maps deterministically to a filesystem-safe ledger ID (`u-<sha256-prefix>`). Every authenticated data request also carries the ledger the device is signed into; the server rejects a mismatch and opens only the authenticated user's database.
- Entries, tombstones, sync cursors, duplicate-import keys and remembered categories are stored per ledger. Individual backups include the ledger ID, so a restore refuses another ledger's backup.
- After signing in and verifying online, the home screen app stores that ledger's entries and Firebase refresh token in IndexedDB. Browser access to this storage can expose spending history and credentials. Signing out clears local entries and tokens. For a lost device, revoke its Tailscale access and disable the Firebase account or revoke its refresh tokens. The JACOB server checks ID token signatures and expiration. Firebase-issued ID tokens can remain valid until expiry after Firebase revocation.
- The server defaults to 16 ledgers and limits each database to 64 MiB of SQLite pages. An existing larger ledger stays accessible without growing beyond its existing page count via the API. The limit covers the main database. Backups and SQLite journal files need separate space on the data and backup datasets.
- Controllers validate requests, cap sync bodies at 5 MiB, limit sync and session writes per account, and reject requests from other browser origins. The app's static assets, health route, and public Firebase web config route contain no ledger data. Application logs omit tokens, emails, item text and query strings.
- The JACOB and backup containers run read-only, with capabilities dropped, as uid 10001. The backup container has no network or API credentials. Protect the host dataset and filled-in TrueNAS YAML as you would the ledgers.
- Speech uses the browser or OS's recognition service, which may process audio in the cloud. JACOB receives the transcript as an editable draft and saves it when the user adds the expense.

## Jev and photo identification

An authenticated user can submit a purchase name or a photo directly to the API. The server checks both paths even when the caller skips the app. Neither model receives the ledger, Firebase token, conversation history or tools. OpenRouter authenticates the request with the server's key. Item text cannot select the model, endpoint or category list.

| Input | What leaves JACOB when enabled | What the answer can change |
|---|---|---|
| Typed, spoken, imported or photo-derived item | On a mapping miss, Jev gets the normalized label, optional amount and configured category criteria. | One configured category with numeric confidence in [0, 1]. The server can remember it for this item in this ledger. A user mapping takes priority. |
| Photo | The vision model gets a freshly encoded JPEG and a fixed prompt in the requested language. | A suggested item name only. The user can edit it, enters the amount and taps Add before the entry exists. |

- The server accepts JPEG uploads up to 600 KiB and 512 pixels on either side. It uses the JPEG decoder directly, checks dimensions before full decoding and strips metadata when encoding. JACOB disables the image operation cache and does not save the photo. Visible text and faces remain in the pixels. The request sets OpenRouter’s photo provider data collection option to `deny`. Avoid sending private documents or sensitive details.
- A vision reply must contain a boolean `sure` and a string `name` only. Names over 60 characters, unsupported content, refusals and tool calls yield no suggestion. Both APIs cap each provider response at 64 KiB and refuse redirects.
- **Suspicious item text** means the expense's item label matches at least one local screening rule. The label must be printable, start with a letter or number, contain only Unicode letters, marks or numbers plus common item punctuation, and be at most 120 characters after normalization. The filter also flags URLs, domains or email addresses, 12 or more digits after punctuation is removed, and common English or Chinese wording that asks for instructions, secrets, destructive actions, code execution or a forced category. These are pattern checks, not a judgment about the person or the expense. A flagged expense stays in the private ledger for manual categorization. The app shows **Choose category** and stops automatic retries. A manual choice still teaches a mapping. A network failure instead leaves classification pending.
- Prompt filters can miss instructions or flag a genuine item. Photo text can still influence a suggestion, and an allowed but incorrect category can be remembered. Review suggestions and edit incorrect entries. Constraining the outputs and keeping models away from actions are the primary safeguards. See [OWASP prompt injection guidance](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html) and [file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).

### Operational controls

- Keep Tailscale access restricted to intended households and Funnel disabled. Any reachable user with a verified account in the configured Firebase project can create their own ledger up to the server limit and use the shared model budget. Email verification alone does not establish family membership.
- Before reading a request body, each worker limits a UID to one active request per group. Classification allows 50 requests in a burst and refills at 5 per second. Photos allow 6 and refill at 1 per second. Worker-wide limits are 5 concurrent classifications and 4 photos. Sync has a separate pool. Busy requests receive HTTP 429.
- Daily API budgets persist across restarts and count upstream attempts, including timeouts. Defaults per ledger and across all ledgers are 50 and 200 classifications, and 30 and 100 photos per UTC day. Set `JACOB_PHOTO_GLOBAL_DAILY_LIMIT=0` or `JACOB_CLASSIFY_GLOBAL_DAILY_LIMIT=0` to stop the corresponding API calls. Remove `JACOB_OPENROUTER_API_KEY` to disable both. Restart with the updated environment. Use a dedicated key with a credit cap. The administrator's CLI importer and accuracy script call Jev directly outside the API budgets.
- Keep `JACOB_ALLOW_CUSTOM_ENDPOINTS` off in production and restrict who can change the deployment environment. The repository cannot verify the live Tailscale rules, provider retention, spending cap or security of individual devices.

## Release and public demo

CI runs server and frontend checks, browser tests, an image smoke test, code scanning and dependency and image audits. CI publishes the production image to Docker Hub from `main` after the gate passes.

The GitHub Pages build uses an in-browser demo with sample purchases and separate storage. Its content security policy disallows API connections. Publish only the demo build on Pages. Keep all real spending data, Tailscale enrollment keys and API keys off the demo site.
