# Operations

Run commands in the repo directory on the Docker host.

```sh
docker compose ps
docker compose logs --tail 50 jacob backup tailscale
```

## Backup

The `backup` container copies the database daily at `JACOB_BACKUP_HOUR` (3) in `TZ` (`Asia/Taipei`), and at start
if the newest copy is over 24 hours old. Each copy is integrity-checked. Files are
`jacob-YYYYMMDDTHHMMSSZ.db` (UTC), mode 0640, owned by uid 10001. Kept: 7 daily, 4 weekly, 6 monthly. Only the
newest file of a day survives the next backup of that day; copy a file elsewhere if you want to keep it.

```sh
docker compose exec backup python backup.py run      # one backup now
sudo ls -l data/backups                              # or your JACOB_BACKUP_HOST_DIR
```

**Off-box backup is not built.** The database and its backups are on the same host; a dead disk takes both.
(restic to R2 or B2 is only an idea for later.) Your other copies are:

- the phone, which holds everything and refills an empty server on its next sync;
- the JSON export (Settings > Export JSON), if you save it somewhere else.

Nothing alerts you if the server's backup fails. "Last backed up" in the app means the last successful **sync**,
not the last backup file. Look at `docker compose logs backup` now and then.

## Restore

> **Warning: never roll the database back any other way without the step below.** A VM, ZFS or TrueNAS snapshot
> rollback, or a hand copy of `jacob.db`, keeps the same `server_id`. The phone then notices only if the server's
> change counter is behind the phone's; once later writes (an import, say) pass it, the app shows "Synced" while
> the server is missing rows. See [after a snapshot or hand copy](#after-a-snapshot-or-hand-copy).

```sh
sudo ls data/backups                                 # choose a file
docker compose stop jacob backup
docker compose run --rm backup python backup.py restore /backups/<file> --yes
docker compose up -d
```

`/backups/` is the path inside the container. The command checks the file, saves the current database as
`pre-restore-*.db` in the backup directory (never pruned; delete it yourself), and gives the restored database a
new `server_id`.

At its next sync the phone sees this, sends everything it has, and newer phone edits win. So a restore recovers a
lost or damaged **server**; it does **not** undo a change or delete made on the phone. To roll the phone back too:
turn Tailscale off on the phone, restore, delete the app icon (this erases the phone's data, including unsynced
entries), install again, then turn Tailscale on and enter the settings.

### After a snapshot or hand copy

Do this right after the rollback, **before the phone syncs** (keep the app closed or Tailscale off on the phone;
the containers may start by themselves after a VM rollback). It runs the database through `restore`, which gives
it a new `server_id`:

```sh
docker compose stop jacob backup tailscale
docker compose run --rm backup python backup.py run        # prints: Backup written: /backups/<file>
docker compose run --rm backup python backup.py restore /backups/<file> --yes
docker compose up -d
```

- `backup.py run` removes older backups of the same day. If one of them may hold more than the rolled-back
  database, copy it elsewhere first.
- After a hand copy, first run `sudo chown 10001:10001` on the copied file, and do not leave an older
  `jacob.db-wal` or `jacob.db-shm` beside it. Using `restore` on the file instead avoids all of this.

**If the phone already synced**, do the same steps. At its next sync it sees the new `server_id` and sends every
row it holds again. Rows that were only on the server and never reached the phone are not recovered this way
(rerun the CSV import, or restore a newer backup).

### Drill (safe while running)

Restores into a temporary file inside a throwaway container, leaving the live database alone:

```sh
docker compose run --rm -e JACOB_DB_PATH=/tmp/drill/jacob.db backup python backup.py restore /backups/<file> --yes
```

It passes if it prints `Restored ...`. Ignore the line about starting the server.

### New host

Do setup steps 4.1 to 4.2, copy a backup file into the backup directory, `sudo chown 10001:10001` it, run the
`restore` command above, then `docker compose up -d --build`. With no backup at all, just start: the phone uploads
its copy.

## Upgrade

Take a backup first. `compose.yaml`, `config/` and `deploy/` come from your checkout, so always `git pull`.

**Local build:**

```sh
git pull
docker compose up -d --build
```

**Published image, by digest:**

1. Open the latest `CI` run on `main`, job "Publish image to GHCR". The job summary has a `Digest:` line:
   `ghcr.io/<user>/jacob-server@sha256:...`.
2. The package starts private. Make it public (GitHub > your Packages > `jacob-server` > Package settings), or
   once: `docker login ghcr.io -u <user>` with a token that has `read:packages`.
3. Put the whole value in `.env` as `JACOB_IMAGE=`, then:

   ```sh
   git pull
   docker compose pull jacob backup
   docker compose up -d --no-build
   ```

The image is amd64 only. It is the exact image that was smoke-tested and scanned.

**Check:** `docker compose ps` is healthy and the app syncs.

## Rollback

- Published image: put the previous digest back in `JACOB_IMAGE`, then the same `pull` and `up` commands. Keep a
  note of the digest you run (it is the `JACOB_IMAGE` line).
- Local build: `git checkout <old-commit>`, then `docker compose up -d --build`. Later `git checkout main`.

A database written by a newer schema is refused by older code. Then restore the backup taken before the upgrade.

## Rotate the token

1. `openssl rand -hex 32`
2. Put it in `.env` as `JACOB_TOKEN`, then `docker compose up -d`.
3. In the app: Settings > Token > **Save and test**.

If the phone is lost: rotate the token, and remove the phone from your tailnet in the admin console.

OpenRouter key: create a new one, edit `JACOB_OPENROUTER_API_KEY`, `docker compose up -d`, delete the old one.

Tailscale: the login is kept in the `tailscale-state` volume. If you remove it (`docker compose down -v`), put a
fresh `TS_AUTHKEY` in `.env` and disable key expiry again.

## Categories

1. Edit `config/categories.json` (name and description; names must be unique).
2. `docker compose restart jacob`. The phone gets the list at its next sync.
3. Commit and push, so the app's built-in default (used before the first sync) is redeployed. With the server on a
   separate checkout, `git pull` there and restart.

A new category gets a grey tile with its first letter. To give it an icon and a colour, add it to
`app/src/components/categoryStyle.ts`.

Renaming or removing a category does **not** change old entries: they keep the old name and it still shows in the
summary. Change them one by one in the app if you want. Remembered item-to-category choices that point to a removed
name are ignored, so those items are classified again. If you had chosen that category yourself, pick the new one
once, or the item is sent to Jev every time. Update `[category_map]` in `config/import.toml` if you will import
again.

## CI

- Runs on pull requests, pushes to `main`, and weekly. Only a push to `main` that passes `CI gate` deploys the app
  and publishes the image. A new image does not reach your server until you upgrade it.
- GitHub disables scheduled runs after 60 days without repository activity; re-enable on the Actions tab.
- A CodeQL finding of medium or higher fails the job. Dismissing the alert in the web UI does not unblock it; fix
  the code.
- Dependabot updates npm, uv, Docker, Compose and Actions pins. It does **not** update the actionlint, gitleaks and
  Trivy image digests in `.github/workflows/ci.yml`: bump tag and digest by hand.
- The Tailscale image is pinned but not scanned by Trivy.
- The image for publishing is kept one day. To retry an older failed publish, use "Re-run all jobs".
