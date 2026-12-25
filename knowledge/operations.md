# Operations

## Accounts & devices

Accounts are managed through Firebase Authentication (Email/Password with required email verification). Anyone with access to your Tailscale node can sign up, verify their email, and automatically receive an isolated ledger. To disable or delete an account (or revoke refresh tokens for a lost device), use the Firebase Console and revoke the device's Tailscale access.

## Backups

The backup service discovers every ledger under `/data/ledgers` automatically and saves each into its own folder in the backup dataset. It checks hourly scheduling in the configured time zone (default 03:00 Asia/Taipei) and takes a backup at startup for ledgers without a recent copy. Per-ledger retention keeps 7 daily, 4 weekly and 6 monthly copies. On TrueNAS these files are under `/mnt/Family/apps/jacob/backups`.

Run these in a Compose checkout or use the equivalent container command on TrueNAS.

```sh
docker compose exec backup python backup.py run
docker compose exec backup python backup.py run --ledger <ledger-id>
```

The in-app backup status reports the last successful phone sync. To confirm a disk backup, check the backup directory and the backup service log. The phone's JSON export is another copy of that ledger.

## Restore a ledger

Stop the app and backup processes first. Review which backup and ledger you are using. The restore validates that the backup belongs to the selected ledger, saves the current database and replaces it. Other ledgers keep their database files. A phone can replay newer edits after a restore through normal sync.

```sh
docker compose stop jacob backup
docker compose run --rm backup python backup.py restore /backups/<ledger-id>/jacob-YYYYMMDDTHHMMSSZ.db --ledger <ledger-id> --yes
docker compose up -d
```

If the files were rolled back by a ZFS snapshot or a copy, run the backup and restore command against that ledger before bringing JACOB back online. A restore renews its sync server ID so phones detect the change.

## Release updates

TrueNAS follows the image tag in the install YAML. Update both app and backup services together. A fixed Docker Hub release tag or digest lets you pick an earlier image. Keep a pre-upgrade backup whenever a release changes the database.

## Category configuration

The default category list is bundled with the image. Compose also mounts `config/categories.json` for deployments that edit it. Category names remain stable in data and exports when switching languages. A custom category without a translated name displays its configured name.
