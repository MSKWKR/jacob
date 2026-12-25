# Setup

Do the steps in order. Each ends with a check. Parts that have never been run for real are listed under
[Unverified](README.md#unverified).

Placeholders: `<user>` is your GitHub user name, `<repo>` the repository name, `<tailnet>` your tailnet name.

The main route is a Linux VM with Docker. For TrueNAS SCALE, read [step 4b](#4b-truenas-scale-instead-of-a-vm)
before step 4.

You need: a GitHub account, a Tailscale account, an OpenRouter account, an x86-64 Linux Docker host, an iPhone.

## 1. OpenRouter key

1. Add a little credit at openrouter.ai.
2. Create an API key **with a credit limit**.

Item text and amount go to OpenRouter and TypeSafe. OpenRouter's documentation does not state retention for Jev.
Without a key everything still works; new items just stay uncategorized until you pick a category.

**Check:** you have the key and it shows a limit.

## 2. Tailscale

In the Tailscale admin console:

1. DNS page: enable **MagicDNS** and **HTTPS Certificates**. Note your tailnet name (`<tailnet>.ts.net`).
2. Settings > Keys: generate an auth key that is **not reusable** and **not ephemeral**.

The certificate publishes the machine name and tailnet name in public Certificate Transparency logs.

**Check:** MagicDNS and HTTPS show as enabled, and you have a `tskey-auth-...` key.

## 3. GitHub

Do this before anything on the phone. In this order:

1. Create a **public**, empty repository. A fork will not deploy.
2. Repository Settings > Pages > Source: **GitHub Actions**. Do this before the first push.
3. Settings > Advanced Security: enable **Dependabot alerts**, **secret scanning** and **push protection**.
   Leave CodeQL **default setup off**: it conflicts with the CodeQL job in the workflow.
4. From your copy of the code:

   ```sh
   git status                 # .env and handoff.md must NOT be listed
   git add -A
   git status                 # read the list once more
   git commit -m "Initial commit"
   git remote add origin git@github.com:<user>/<repo>.git
   git push -u origin main
   ```

5. Wait for the `CI` workflow on the Actions tab. If the deploy job failed because Pages was not enabled yet,
   enable it and choose "Re-run failed jobs".
6. Settings > Branches (or Rules): protect `main` and require the status check **`CI gate`**. It is selectable
   once it has run. After this, change `main` through pull requests.

**Check:** `CI gate` is green and `https://<user>.github.io/<repo>/` shows the app.

## 4. Server

On the Docker host (a current Docker Engine with the Compose plugin, git, openssl):

### 4.1 Get the code and fill `.env`

```sh
git clone https://github.com/<user>/<repo>.git
cd <repo>
cp .env.example .env
chmod 600 .env
openssl rand -hex 32          # this is JACOB_TOKEN; also save it in your password manager
```

Edit `.env`:

| Variable | Value |
|---|---|
| `JACOB_TOKEN` | the string from `openssl` |
| `JACOB_ALLOWED_ORIGIN` | `https://<user>.github.io`: lowercase, **no path, no trailing slash** |
| `TS_AUTHKEY` | the key from step 2. Keep it in the file: it must not be empty, though only the first login uses it |
| `JACOB_OPENROUTER_API_KEY` | the key from step 1 |
| `JACOB_DATA_DIR` | database directory; the default `./data/db` is fine |
| `JACOB_BACKUP_HOST_DIR` | backup directory; the default `./data/backups` is fine |

The other variables have working defaults. `TS_HOSTNAME` (default `jacob`) is the machine's name in your tailnet.

A variable already set in your shell overrides the same name in `.env`.

**Check:** `docker compose config -q` prints nothing.

### 4.2 Directories

The containers run as uid 10001. Use your own paths if you changed them in `.env`.

```sh
mkdir -p data/db data/backups
sudo chown 10001:10001 data/db data/backups
sudo chmod 700 data/db data/backups
chmod -R a+rX config deploy
```

If a data directory is missing or not owned by 10001, the start fails on purpose.

**Check:** `ls -ld data/db data/backups` shows owner `10001`.

### 4.3 Start

```sh
docker compose up -d --build
```

(A plain `up` also works, but first prints a harmless "pull access denied" before it builds.)

To run the image CI published instead of building, see [Upgrade](operations.md#upgrade).

**Check:**

```sh
docker compose ps        # jacob healthy, backup up, tailscale healthy (can take a minute)
docker compose logs jacob backup tailscale
```

The backup container may log `backup skipped` on a new install. It retries 5 minutes later.

### 4.4 Finish in Tailscale

Admin console > Machines > `jacob` > **Disable key expiry**. Otherwise the server drops off your tailnet when the
node key expires.

**Check:** from any device on your tailnet, `https://jacob.<tailnet>.ts.net/health` shows `{"status":"ok"}`.
The first request can be slow while the certificate is issued.

## 4b. TrueNAS SCALE instead of a VM

**Not tried.** A custom app is made from pasted YAML, so it cannot build the image and may not read `.env`.

1. Use the published image: `ghcr.io/<user>/jacob-server@sha256:<digest>` (see [Upgrade](operations.md#upgrade)
   for where the digest is; `<user>` in lowercase). The GHCR package starts **private**: make it public
   (GitHub > your Packages > `jacob-server` > Package settings), or give TrueNAS a registry login with a
   `read:packages` token.
2. Create datasets for the database and the backups, owned by `10001:10001`, mode 700.
3. Put copies of `config/` and `deploy/` on a dataset, readable by everyone (`chmod -R a+rX`).
4. Paste `compose.yaml` with these changes: delete the `build:` block, replace every `${...}` with its value,
   and make `./config` and `./deploy` absolute host paths.

The pasted YAML contains your secrets. The existing TrueNAS Tailscale app is not used: this stack brings its own
node. Then do 4.4. Scripts in later steps need a shell in the `jacob` or `backup` container instead of
`docker compose`.

## 5. iPhone

1. Install the Tailscale app, sign in to the same tailnet, switch it on.
2. In Safari, open `https://jacob.<tailnet>.ts.net/health`. It must show `{"status":"ok"}`.
3. In Safari, open `https://<user>.github.io/<repo>/`, then Share > **Add to Home Screen**.
4. From now on, use only the home screen icon. A Safari tab has separate storage.
   **Deleting the icon deletes the data on the phone.**

**Check:** the app opens from the icon, also in airplane mode (after it has loaded once).

## 6. In-app settings

In the app, Settings tab: enter the server URL `https://jacob.<tailnet>.ts.net` and the token, then
**Save and test**.

| Message | Cause |
|---|---|
| OK. Connected and synced. | Done |
| Wrong token. | Token differs from `JACOB_TOKEN` |
| Server unreachable. | Tailscale off, wrong URL, server down, **or wrong `JACOB_ALLOWED_ORIGIN`** (browsers hide CORS refusals) |

After changing `.env`, run `docker compose up -d`.

**Check:**

- Add `chicken bento 90`. It gets a category, or appears under "Needs review".
  If it stays "Pending category", run `docker compose logs jacob`.
- "Last backed up" shows now. "Storage on this phone" should say Protected.
- Export JSON, save it to Files, then load it with Import JSON.
- Delete the test entry.

## 7. Accuracy and threshold

This calls the real model and costs a little. Make `items.csv` with about 30 items you really buy, Chinese ones
included, and the category you expect (names from `config/categories.json`):

```csv
item,expected_category
chicken bento,Food
雞腿便當,Food
```

```sh
chmod 644 items.csv
docker compose run --rm -v "$PWD/items.csv:/import/items.csv:ro" jacob python accuracy.py /import/items.csv
```

It prints each answer and a table per threshold. Pick the lowest threshold whose "accuracy among accepted" you can
live with, set `JACOB_CONFIDENCE_THRESHOLD` in `.env` (default 0.8), and run `docker compose up -d`.
To improve weak categories, edit their descriptions ([Categories](operations.md#categories)).

`*.csv` is gitignored; do not force-add it.

**Check:** a mismatch list and an "Overall accuracy" line, with few or no failures.

## 8. Import your old CSV (optional)

Copy the file to the repo directory on the host as `old.csv`, then:

```sh
chmod 644 old.csv
cp config/import.example.toml config/import.toml
chmod 644 config/import.toml
docker compose exec backup python backup.py run
docker compose run --rm -v "$PWD/old.csv:/import/old.csv:ro" jacob python import_csv.py /import/old.csv --dry-run
```

A dry run writes nothing and calls nothing. Edit `config/import.toml` until its report is right:

| The report says | Do |
|---|---|
| Cannot tell which columns to use | Set the printed names under `[columns]` |
| Dates could be day/month or month/day | Set `date_formats`, e.g. `["%d/%m/%Y"]` |
| Unmapped old categories | Paste the printed lines under the existing `[category_map]` header and correct the guesses |
| Unknown payment names | Map them under `[payment_map]` |
| unrecognised date | ROC years (`115/03/05`) are not supported: convert them to `2026-03-05` in the file first |
| `amount = ""  # no column recognised`, with separate expense and income columns | Set `amount` to the **expense** column. Income rows are then skipped as "amount is not a number" |

Columns are auto-detected from common English and Traditional Chinese headers. A summary block above the header
is skipped. Files may be UTF-8, UTF-16 or
Big5; for anything else add `--encoding NAME`. Instead of mapping every old category, `--classify-unmapped` lets
Jev decide those rows.

Then run for real (the same command without `--dry-run`):

```sh
docker compose run --rm -v "$PWD/old.csv:/import/old.csv:ro" jacob python import_csv.py /import/old.csv
rm old.csv
```

Running it twice adds nothing new.

**Check:** the output says `Added: N entries`. Open the app; after the sync the entries and monthly totals are
there.

Then read [Restore](operations.md#restore) and do the drill once.
