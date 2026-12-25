# Operations

## Devices

Edit `JACOB_LEDGERS` in the TrueNAS app's private YAML and redeploy to add or remove a device code. A person can have multiple device codes in their existing ledger. If a phone is lost, revoke its Tailscale access and remove its device code. The other devices keep syncing with their own codes.

## Backups

The backup service saves each ledger into its own folder in the backup dataset. It checks hourly scheduling in the configured time zone (default 03:00 Asia/Taipei) and takes a backup at startup for ledgers without a recent copy. Per-ledger retention keeps 7 daily, 4 weekly and 6 monthly copies. On TrueNAS these files are under `/mnt/Family/apps/jacob/backups`.

Run these in a Compose checkout or use the equivalent container command on TrueNAS.

```sh
docker compose exec backup python backup.py run
docker compose exec backup python backup.py run --ledger personal
```

The in-app backup status reports the last successful phone sync. To confirm a disk backup, check the backup directory and the backup service log. The phone's JSON export is another copy of that ledger.

## Restore a ledger

Stop the app and backup processes first. Review which backup and ledger you are using. The restore validates that the backup belongs to the selected ledger, saves the current database and replaces it. Other ledgers keep their database files. A phone can replay newer edits after a restore through normal sync.

```sh
docker compose stop jacob backup
docker compose run --rm backup python backup.py restore /backups/personal/jacob-YYYYMMDDTHHMMSSZ.db --ledger personal --yes
docker compose up -d
```

If the files were rolled back by a ZFS snapshot or a copy, run the backup and restore command against that ledger before bringing JACOB back online. A restore renews its sync server ID so phones detect the change.

## Release updates

TrueNAS follows the image tag in the install YAML. Update both app and backup services together. A fixed Docker Hub release tag or digest lets you pick an earlier image. Keep a pre-upgrade backup whenever a release changes the database. The pre-multiuser images used a single database and have a different deployment configuration.

## Category configuration

The default category list is bundled with the image. Compose also mounts `config/categories.json` for deployments that edit it. Category names remain stable in data and exports when switching languages. A custom category without a translated name displays its configured name.
