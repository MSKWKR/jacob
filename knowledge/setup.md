# Setup

Production is a TrueNAS custom app. It serves the app and its API together over Tailscale. Each person gets a private ledger. After pairing, the home screen app works offline and syncs when it can reach the server again.

## TrueNAS

1. In the TrueNAS shell, prepare the host directories as uid and gid 10001. Run the command as root, or use `sudo`.

   ```sh
   install -d -m 700 -o 10001 -g 10001 /mnt/Family/apps/jacob/db /mnt/Family/apps/jacob/backups
   ```

2. Enable MagicDNS and HTTPS certificates in Tailscale. Create an enrollment key for the JACOB node.
3. Save a private copy of [the YAML template](../deploy/truenas.example.yaml) as `truenas.yaml` and fill the placeholders. Generate each device code independently with `openssl rand -hex 32`. Give every person their own stable ledger ID and list their device codes under that ID. Use lowercase letters, digits, hyphens or underscores. Start the ID with a letter or digit. Never reassign an existing ID to another person.
4. Optional. Leave `JACOB_OPENROUTER_API_KEY` empty to classify manually. If you enable Jev, tell each user that the server sends unmatched item text and amounts to OpenRouter. Set a credit limit on its key. JACOB also limits calls per ledger per day.
5. In Apps, install via YAML, name the app `jacob`, and paste the filled-in YAML. Check that the app and its Tailscale service become healthy. Open the JACOB node's HTTPS address with Tailscale on.
6. Share the **jacob** machine with each person using their own Tailscale account, as with SHOKU. Send their device code privately. To add or revoke a device, edit that ledger's list and redeploy the TrueNAS app. An empty list disables access to that ledger.

The template uses `mskwkr/jacob:latest` for the app and backup services. Update the image through TrueNAS. Keep the data and backup directories across updates. See [Operations](operations.md) for backup and restore.

## Each phone

1. Turn on Tailscale, accept access to the JACOB machine and open its HTTPS address in Safari.
2. Choose Share > Add to Home Screen. Open the app from the icon and enter the device code while online.
3. Add an entry such as `雞腿便當９０元`. Open Settings and check that the app synced. Test opening the app and adding an entry in airplane mode. Reconnect to sync.
4. Use the header language button to switch between English and 繁體中文. The language initially follows the device's browser locale.

On the Entries tab, **Voice** uses the browser's speech recognition in the app language. If it is unavailable,
use the keyboard's mic. Review the draft before adding the expense.

Each installation is paired to one ledger. To move an installation to a different ledger, first sync or export any local work and then remove that site's data before pairing again. A replacement code for the same ledger can be entered in Settings. Exports are available under **Your data**.

## Compose development or self-hosting

Use `compose.yaml` with `.env.example`. Set `JACOB_LEDGERS` and `TS_AUTHKEY`, and prepare the two configured host directories with uid and gid 10001. Use `docker compose up -d --build` for a local build or set `JACOB_IMAGE=mskwkr/jacob:latest` and use `docker compose up -d --no-build` for the published image.

## Imports

**JSON** and **CSV** are both available in the app under Settings > Your data. Pair the phone to the destination ledger first:
- **Import JSON** merges a JACOB JSON export into that ledger and syncs the imported rows.
- **Import CSV** reads third-party bookkeeping exports (UTF-8, UTF-16, and Big5; comma, semicolon, or tab delimited), auto-detects English and Traditional Chinese headers, skips income rows, lets you preview and map columns/categories/payments, and skips duplicates on re-import.

For batch or scripted migrations with a TOML mapping file, the administrator CLI is also available:

```sh
docker compose run --rm -v "$PWD/expenses.csv:/import/expenses.csv:ro" jacob \
  python import_csv.py /import/expenses.csv --ledger personal --dry-run
```

Check the dry run, then repeat without `--dry-run`. The importer recognizes common English and Traditional Chinese headers and reads UTF-8, UTF-16 and Big5. Keep real exports, CSVs and config with keys out of the repository.
