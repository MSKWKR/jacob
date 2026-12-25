# Security

One user. What is protected: your spending history, the server token and the OpenRouter key.

## Where secrets and data are

| Thing | Where |
|---|---|
| OpenRouter key, Tailscale auth key | `.env` on the server |
| Server token | `.env` on the server; IndexedDB on the phone, unencrypted |
| Entries | IndexedDB on the phone; SQLite and backups on the server, unencrypted; any export you save |

Anyone with Docker or root access on the host can read all of it. Exports do not contain the token.
The repository is public: it must hold no secrets, hostnames or real data.

## Controls

- No published ports. The server is reachable only through `tailscale serve` (Funnel is off) on your tailnet.
- Everything under `/api/` needs the bearer token (constant-time comparison, checked before the body is read).
  `/health` and the app's own files do not; they hold no data. Requests from another origin get 403 and there are no
  CORS headers. A client that sends no `Origin` (curl) needs only the token.
- Bodies over 5 MB are refused; input is validated; no API docs routes; logs hold no tokens or item text, and
  access logs drop query strings.
- `jacob` and `backup` run as uid 10001, read-only, without capabilities. `backup` has no network and no secrets.
  The `tailscale` container runs the official image's default user, with all capabilities dropped.
- The built app has a Content Security Policy that allows only its own scripts and connections
  to its own server.
- CI: actions pinned by commit, gitleaks, CodeQL, dependency audits, Trivy on the server image.

## Risks you should know

**The address is part of the data.** The phone ties its copy to the app's address. Before changing `TS_HOSTNAME` or
the tailnet name, sync or export; then add the icon again from the new address and enter the token.

**Your GitHub account controls the app.** Whoever can push to `main` can publish an image that reads your
data and token, if you install it. Use a passkey or 2FA, and keep branch protection on.

**Certificate Transparency.** The Tailscale certificate publishes the machine name and tailnet name in public
logs. Do not put anything personal in `TS_HOSTNAME`.

**Third parties.** Item text and amount are sent to OpenRouter and TypeSafe for items without a remembered
category (the importer and accuracy script send them too). Retention for Jev is not documented by OpenRouter.
Do not type things you would not send them.

**Cost.** Set a credit limit on the OpenRouter key. The server has no rate limit, so a leaked token can spend
credit.

**Tailnet.** Under a default allow-all policy, every device in your tailnet can reach the server; the token is
what stops them. Restrict it with Tailscale access controls if others share the tailnet.

**Lost phone.** The token is on it. Rotate it and remove the device ([Operations](operations.md#rotate-the-token)).

**No off-box backup, no alerting.** See [Operations](operations.md#backup).
