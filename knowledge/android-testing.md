# Android Testing

JACOB uses a two-tier model to cover Android behavior without needing a physical Android phone on every change.

## Two-tier mobile testing model

- **Tier 1 — Automated CI (`app/e2e/`)**: Playwright runs against Pixel and iPhone profiles (`app/playwright.config.ts`) with CDP Slow 3G / offline throttling and fault injection. This catches network stalls, auth and email-verification failures, unresponsive buttons, and layout regressions on every PR.
- **Tier 2 — Manual / on-demand Android Emulator**: Android Studio AVD (or standalone Android SDK CLI tools) runs real Android Chrome and installed PWAs (WebAPKs). Use it before releases or after mobile UI/auth changes to catch things desktop Chromium cannot faithfully emulate:
  - Installed PWA (WebAPK) lifecycle and offline relaunch
  - Chrome Custom Tab email-verification app switching
  - Gboard IME (`zh-TW` Bopomofo/Pinyin) composition and `visualViewport` keyboard resizing
  - Android `navigator.share`, file picker, and camera capture
  - Hardware / gesture Back button behavior while sheets are open

### Why Android Studio AVD over Genymotion

Prefer **Android Studio AVD** (or the standalone Android SDK command-line tools) over Genymotion:

- Free for local development with official Google Play `x86_64` system images
- Ships real Chrome that updates through the Play Store and supports WebAPK installation
- Works natively with `adb reverse` and Playwright's experimental `_android` CDP bridge

## Setting up Android Emulator on Linux (with KVM)

Hardware acceleration via KVM is required for usable emulator performance.

### 1. Verify KVM access

Check that `/dev/kvm` exists and your user can read and write it:

```sh
ls -l /dev/kvm
id -nG
```

If `/dev/kvm` is owned by `root:kvm` and your user is not in the `kvm` group, add yourself and log out and back in:

```sh
sudo usermod -aG kvm "$USER"
```

You can verify readiness at any time with `./deploy/android-emulator.sh check`.

### 2. Install the emulator and a Google Play image

Choose either Android Studio (GUI) or the standalone command-line tools (no IDE).

#### Option A: Android Studio Device Manager

1. Install [Android Studio](https://developer.android.com/studio) and complete the initial SDK setup (default SDK location: `~/Android/Sdk`).
2. Open **More Actions → Virtual Device Manager** (or **Tools → Device Manager**).
3. Click **Create Virtual Device**, choose a Pixel profile (for example, **Pixel 8** or **Pixel 9**), and select an **`x86_64`** system image labeled **Google Play** (not plain AOSP, so Chrome and WebAPK installation match real devices).
4. Finish creating the AVD.

#### Option B: Headless / CLI-only (`commandlinetools`)

1. Download the Linux **Command line tools only** zip from the [Android Studio downloads page](https://developer.android.com/studio#command-line-tools-only) and unpack it so the binary sits at `~/Android/Sdk/cmdline-tools/latest/bin/sdkmanager`:

   ```sh
   mkdir -p ~/Android/Sdk/cmdline-tools
   unzip commandlinetools-linux-*.zip -d ~/Android/Sdk/cmdline-tools
   mv ~/Android/Sdk/cmdline-tools/cmdline-tools ~/Android/Sdk/cmdline-tools/latest
   ```

2. Add the SDK to your shell profile (`~/.bashrc` or `~/.zshrc`):

   ```sh
   export ANDROID_HOME="$HOME/Android/Sdk"
   export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
   ```

3. Install `platform-tools`, `emulator`, and a Google Play `x86_64` system image, then create an AVD:

   ```sh
   sdkmanager --licenses
   sdkmanager "platform-tools" "emulator" "platforms;android-35" \
     "system-images;android-35;google_apis_playstore;x86_64"
   avdmanager create avd \
     -n jacob-pixel \
     -k "system-images;android-35;google_apis_playstore;x86_64" \
     -d pixel_8
   ```

## Connecting the emulator to a local JACOB server

Always expose your local server to the emulator with `adb reverse` instead of `http://10.0.2.2:<port>`:

```sh
./deploy/android-emulator.sh reverse 8000
# Or for Vite dev mode (Vite already proxies /api to 127.0.0.1:8000):
./deploy/android-emulator.sh reverse 5173
```

Open **`http://localhost:8000`** (or **`http://localhost:5173`**) in Android Chrome.

**Why `localhost` matters (secure context):** Chrome treats `http://localhost:<port>` as a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts), so Service Worker registration, PWA install ("Add to Home screen" / WebAPK), IndexedDB persistence, and Web Crypto all work. `http://10.0.2.2:8000` is an insecure origin where Service Workers and PWA installation are blocked.

**Security note:** `adb -e reverse` only targets the emulator (not USB-connected phones), but it exposes the forwarded host loopback port to every app running inside the emulator. Use disposable test accounts/ledgers only — never real spending data or production keys — and remove forwards when finished with `./deploy/android-emulator.sh unreverse` (or `adb -e reverse --remove-all`).

### Running a local server for testing

- **Full PWA + Service Worker (recommended)**: build `app/` first so the production manifest and Workbox service worker are served by FastAPI on port `8000`:

  ```sh
  (cd app && npm run build)
  (cd server && JACOB_APP_DIR=../app/dist uv run uvicorn --factory jacob.main:create_app --host 127.0.0.1 --port 8000)
  ```

- **Fast UI iteration (Vite dev)**: run FastAPI on `127.0.0.1:8000` and `cd app && npm run dev` on `5173` (Vite proxies `/api` to `127.0.0.1:8000`), then reverse only port `5173` with `./deploy/android-emulator.sh reverse 5173`.
- **Demo build (no backend / Firebase needed)**: build and preview the offline demo bundle on port `4173`:

  ```sh
  (cd app && npm run build:demo && npx vite preview --outDir test-results/demo --host 127.0.0.1 --port 4173)
  ./deploy/android-emulator.sh reverse 4173
  ```

### Inspecting Android Chrome from desktop

1. Open **`chrome://inspect/#devices`** in desktop Chrome or Chromium (ensure **Discover USB devices** is checked).
2. Find the emulator under **Remote Target** and click **inspect** on the JACOB tab or installed WebAPK window.
3. Use DevTools just like desktop:
   - **Network**: throttle to **Slow 3G** or toggle **Offline**.
   - **Console**: check for uncaught rejections or CSP/service-worker errors.
   - **Application → Service Workers & IndexedDB**: verify Workbox registration, offline reload behavior, and Dexie `entries`/`mappings` dirty flags.

## Android smoke-test checklist

Run through these checks on the emulator before shipping mobile-facing or auth changes:

- [ ] **Sign-up and email verification**: Create an account, open the Firebase verification link in Gmail or a Chrome Custom Tab, switch rapidly back to JACOB, and tap **I verified my email**. Repeat under Slow 3G and brief offline recovery, and verify **Sign out** works cleanly while a slow verification check is in flight.
- [ ] **Slow 3G / offline button responsiveness**: Under DevTools **Slow 3G** and **Offline**, tap **Sync now**, **Add entry**, **Edit → Save / Delete**, and **Export JSON / CSV**. Confirm every button gives immediate feedback, avoids duplicate submissions, and handles Android `navigator.share` plus download fallback without hanging or failing silently.
- [ ] **Installed PWA (WebAPK)**: Install JACOB via Chrome menu → **Add to Home screen** / **Install app** from `http://localhost:8000`, open it from the home-screen icon, reload while offline, switch away to another app and back, and verify the bottom tab bar clears Android's gesture navigation bar.
- [ ] **Gboard IME (`zh-TW` Bopomofo / Pinyin) and keyboard viewport**: Compose Traditional Chinese text with Gboard; confirm pressing `Enter` while composing commits the candidate rather than submitting early. Open `EditSheet` and confirm fields and actions stay reachable via `visualViewport` tracking when the software keyboard opens and closes.
- [ ] **Hardware / gesture Back button**: Open `EditSheet`, `MonthPickerSheet`, and `PhotoSheet` one by one and press Android Back; confirm the experience does not trap focus, leave a stuck backdrop/scroll lock, or lose unsaved state unexpectedly.

## Helper script

[`deploy/android-emulator.sh`](../deploy/android-emulator.sh) checks prerequisites and wraps common `emulator` and `adb` commands without modifying system files or installing packages:

```sh
./deploy/android-emulator.sh check               # Verify /dev/kvm, SDK tools, and AVDs
./deploy/android-emulator.sh list                # Show available AVDs and connected ADB devices
./deploy/android-emulator.sh start               # Boot the first available AVD (-no-boot-anim)
./deploy/android-emulator.sh start jacob-pixel   # Boot a specific AVD (extra emulator flags allowed after name)
./deploy/android-emulator.sh reverse             # Forward emulator tcp:8000 -> host tcp:8000 (default)
./deploy/android-emulator.sh reverse 5173        # Forward a specific port (e.g. Vite dev server)
./deploy/android-emulator.sh unreverse           # Remove all emulator ADB reverse forwards
./deploy/android-emulator.sh help                # Usage summary
```
