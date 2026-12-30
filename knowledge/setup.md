# Setup

Production is a TrueNAS custom app. Tailscale controls who can reach the app and its API. Each verified Firebase account with Tailscale access gets a private ledger automatically. After signing in, the home screen app works offline and syncs when it can reach the server again.

## Firebase

1. In Firebase Console, create or open your project.
2. Under **Authentication → Sign-in method**, enable **Email/Password** (passwordless email link is not required).
3. Under **Project settings → Your apps**, register a Web app (or use an existing one) and copy `projectId` and `apiKey`. No service account private key JSON is needed—the server verifies Firebase ID tokens using Google's public signing keys.

## TrueNAS

1. In the TrueNAS shell, prepare the host directories as uid and gid 10001:

   ```sh
   sudo mkdir -p /mnt/Family/apps/jacob/db /mnt/Family/apps/jacob/backups
   sudo chown 10001:10001 /mnt/Family/apps/jacob/db /mnt/Family/apps/jacob/backups
   sudo chmod 700 /mnt/Family/apps/jacob/db /mnt/Family/apps/jacob/backups
   ```

2. Enable MagicDNS and HTTPS certificates in Tailscale. Create an enrollment key for the JACOB node.
3. Save a private copy of [the YAML template](../deploy/truenas.example.yaml) as `truenas.yaml` and restrict permissions (`chmod 600 truenas.yaml`). Fill in `JACOB_FIREBASE_PROJECT_ID`, `JACOB_FIREBASE_API_KEY`, and `TS_AUTHKEY`. After Tailscale enrolls on first start, you can remove `TS_AUTHKEY` from the deployed YAML.
4. Optional. Leave `JACOB_OPENROUTER_API_KEY` empty to classify manually. If you enable AI, tell users that OpenRouter receives unmatched item names and amounts for Jev, and resized photos for identification. See [AI controls](security.md#operational-controls) to disable either feature. Set a credit limit on its key. JACOB also applies daily per-ledger and global limits.
5. In Apps, install via YAML, name the app `jacob`, and paste the filled-in YAML. Check that the app and its Tailscale service become healthy. Open the JACOB node's HTTPS address with Tailscale on.
6. Share the **jacob** machine with each family member using their own Tailscale account.

Replace the template's `sha256:REPLACE_WITH_PUBLISHED_DIGEST` placeholder in `x-app` with the digest from the release's GitHub Actions summary. Both `jacob` and `backup` inherit that image. To update an existing installation, update that digest and redeploy in TrueNAS. Keep the data and backup directories across updates. See [Operations](operations.md) for backup and restore.

## Each phone

1. Turn on Tailscale, accept access to the JACOB machine and open its HTTPS address in Safari.
2. Choose Share > Add to Home Screen. Open the app from the icon.
3. Tap **Create account**, enter an email and password, click the Firebase verification link sent to that inbox, and tap **I verified my email**.
4. Add an entry such as `雞腿便當９０元`. Open Settings and check that the app synced. Test opening the app and adding an entry in airplane mode. Reconnect to sync.
5. Use the header buttons to switch between light/dark mode and English / 繁體中文, and pick a color theme under **Settings**.

On the Entries tab, **Voice** uses the browser's speech recognition in the app language (if unavailable, use the keyboard's mic), and **Photo** suggests an item name from a photo when OpenRouter is configured. Review the draft before adding the expense.

To switch accounts on a device, open **Settings → Account → Sign out** (which clears local data on the device after warning if there are unsynced changes) and sign in with the other account.

## Compose development or self-hosting

Use `compose.yaml` with `.env.example`. Set `JACOB_FIREBASE_PROJECT_ID`, `JACOB_FIREBASE_API_KEY`, and `TS_AUTHKEY`, and prepare the two configured host directories with uid and gid 10001. Use `docker compose up -d --build` for a local build. For a published image, set `JACOB_IMAGE` to its digest reference and use `docker compose up -d --no-build`.

## Imports

**JSON** and **CSV** are both available in the app under Settings > Your data. Sign in to the destination account first:
- **Import JSON** merges a JACOB JSON export into that ledger and syncs the imported rows.
- **Import CSV** reads third-party bookkeeping exports (UTF-8, UTF-16, and Big5; comma, semicolon, or tab delimited), auto-detects English and Traditional Chinese headers, skips income rows, lets you preview and map columns/categories/payments, and skips duplicates on re-import.

For batch or scripted migrations with a TOML mapping file, the administrator CLI is also available:

```sh
docker compose run --rm -v "$PWD/expenses.csv:/import/expenses.csv:ro" jacob \
  python import_csv.py /import/expenses.csv --ledger <ledger-id> --dry-run
```

Check the dry run, then repeat without `--dry-run`. The importer recognizes common English and Traditional Chinese headers and reads UTF-8, UTF-16 and Big5. Keep real exports, CSVs and config with keys out of the repository.
