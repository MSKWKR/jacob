#!/usr/bin/env bash
# Helper for checking, launching, and port-forwarding an Android Emulator on Linux.
# Read-only with respect to system configuration: never installs packages or runs sudo.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: deploy/android-emulator.sh <command> [args...]

Commands:
  check                   Verify /dev/kvm access, Android SDK tools, and available AVDs.
  list                    List available AVDs and connected ADB devices.
  start [avd] [flags...]  Start the named AVD (or first available) with -no-boot-anim.
  reverse [port...]       Run `adb -e reverse tcp:<port> tcp:<port>` on the emulator (defaults to 8000).
  unreverse               Run `adb -e reverse --remove-all` to remove emulator port forwards.
  help                    Show this help message.

Examples:
  ./deploy/android-emulator.sh check
  ./deploy/android-emulator.sh start
  ./deploy/android-emulator.sh start jacob-pixel -no-snapshot-load
  ./deploy/android-emulator.sh reverse 8000
  ./deploy/android-emulator.sh unreverse
EOF
}

resolve_sdk_dir() {
  local candidate
  for candidate in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/Android/Sdk"; do
    if [[ -n "$candidate" && -d "$candidate" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

export_sdk_env() {
  local sdk_dir
  if sdk_dir=$(resolve_sdk_dir); then
    export ANDROID_HOME="${ANDROID_HOME:-$sdk_dir}"
    export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$sdk_dir}"
  fi
}

find_tool() {
  local name=$1
  local found
  if found=$(command -v "$name" 2>/dev/null); then
    printf '%s\n' "$found"
    return 0
  fi

  local sdk_dir
  if ! sdk_dir=$(resolve_sdk_dir); then
    return 1
  fi

  local candidates=()
  case "$name" in
    adb)
      candidates=("$sdk_dir/platform-tools/adb")
      ;;
    emulator)
      candidates=("$sdk_dir/emulator/emulator")
      ;;
    avdmanager)
      candidates=(
        "$sdk_dir/cmdline-tools/latest/bin/avdmanager"
        "$sdk_dir/cmdline-tools/bin/avdmanager"
        "$sdk_dir/tools/bin/avdmanager"
      )
      ;;
    *)
      return 1
      ;;
  esac

  local path
  for path in "${candidates[@]}"; do
    if [[ -x "$path" ]]; then
      printf '%s\n' "$path"
      return 0
    fi
  done
  return 1
}

check_kvm_access() {
  if [[ ! -e /dev/kvm ]]; then
    echo "[FAIL] /dev/kvm does not exist (enable virtualization in BIOS/UEFI and load the kvm kernel module)."
    return 1
  fi
  if [[ -r /dev/kvm && -w /dev/kvm ]]; then
    echo "[OK]   /dev/kvm is readable and writable by $(id -un)."
    return 0
  fi
  echo "[FAIL] /dev/kvm exists but is not readable/writable by $(id -un)."
  return 2
}

cmd_check() {
  local status=0
  local need_kvm_group=0
  local need_sdk=0
  local need_avd=0

  echo "== KVM"
  local kvm_rc=0
  check_kvm_access || kvm_rc=$?
  if ((kvm_rc == 2)); then
    status=1
    need_kvm_group=1
  elif ((kvm_rc != 0)); then
    status=1
  fi

  echo "== Android SDK"
  local sdk_dir=""
  if sdk_dir=$(resolve_sdk_dir); then
    echo "[OK]   SDK directory: $sdk_dir"
  else
    echo "[MISS] Android SDK not found (checked ANDROID_HOME, ANDROID_SDK_ROOT, $HOME/Android/Sdk)."
    status=1
    need_sdk=1
  fi

  local tool tool_path emulator_bin=""
  for tool in adb emulator avdmanager; do
    if tool_path=$(find_tool "$tool"); then
      echo "[OK]   $tool: $tool_path"
      if [[ "$tool" == "emulator" ]]; then
        emulator_bin=$tool_path
      fi
    else
      echo "[MISS] $tool not found on PATH or inside SDK."
      status=1
      need_sdk=1
    fi
  done

  echo "== AVDs"
  if [[ -n "$emulator_bin" ]]; then
    export_sdk_env
    local avds=""
    if avds=$("$emulator_bin" -list-avds 2>/dev/null) && [[ -n "$avds" ]]; then
      echo "[OK]   Available AVDs:"
      while IFS= read -r line; do
        [[ -n "$line" ]] && echo "         - $line"
      done <<<"$avds"
    else
      echo "[MISS] No AVDs configured yet."
      status=1
      need_avd=1
    fi
  else
    echo "[SKIP] Cannot list AVDs until 'emulator' is installed."
    need_avd=1
  fi

  if ((status != 0)); then
    local step=1
    echo
    echo "== Next steps"
    if ((need_kvm_group)); then
      echo "  $step. Grant KVM access, then log out and back in:"
      echo "       sudo usermod -aG kvm \"\$USER\""
      step=$((step + 1))
    fi
    if ((need_sdk)); then
      echo "  $step. Install Android Studio or Android commandlinetools into ~/Android/Sdk"
      echo "     (platform-tools, emulator, and a google_apis_playstore x86_64 image)."
      echo "     See knowledge/android-testing.md for copy-pasteable commands."
      step=$((step + 1))
    fi
    if ((need_avd)); then
      echo "  $step. Create a Pixel AVD with a Google Play x86_64 image (Android Studio Device Manager or avdmanager)."
    fi
  else
    echo
    echo "Ready. Start an emulator with: ./deploy/android-emulator.sh start"
  fi

  return "$status"
}

cmd_list() {
  local any_tool=0
  local emulator_bin adb_bin

  echo "== Available AVDs"
  if emulator_bin=$(find_tool emulator); then
    any_tool=1
    export_sdk_env
    local avds=""
    avds=$("$emulator_bin" -list-avds 2>/dev/null || true)
    if [[ -n "$avds" ]]; then
      printf '%s\n' "$avds"
    else
      echo "(none)"
    fi
  else
    echo "(emulator not found — run './deploy/android-emulator.sh check')" >&2
  fi

  echo
  echo "== Connected ADB devices"
  if adb_bin=$(find_tool adb); then
    any_tool=1
    "$adb_bin" devices
  else
    echo "(adb not found — run './deploy/android-emulator.sh check')" >&2
  fi

  if ((any_tool == 0)); then
    return 1
  fi
}

cmd_start() {
  local kvm_rc=0
  check_kvm_access || kvm_rc=$?
  if ((kvm_rc == 2)); then
    echo "Run: sudo usermod -aG kvm \"\$USER\" (then log out and back in)." >&2
    return 1
  elif ((kvm_rc != 0)); then
    return 1
  fi

  local emulator_bin
  if ! emulator_bin=$(find_tool emulator); then
    echo "error: 'emulator' not found. Run './deploy/android-emulator.sh check' and see knowledge/android-testing.md." >&2
    return 1
  fi
  export_sdk_env

  local -a avds=()
  local line
  while IFS= read -r line; do
    [[ -n "$line" ]] && avds+=("$line")
  done < <("$emulator_bin" -list-avds 2>/dev/null || true)

  if ((${#avds[@]} == 0)); then
    echo "error: no AVDs found. Create a Pixel Google Play x86_64 AVD first (see knowledge/android-testing.md)." >&2
    return 1
  fi

  local avd=""
  if (($# > 0)); then
    avd=$1
    shift
    local matched=0 existing
    for existing in "${avds[@]}"; do
      if [[ "$existing" == "$avd" ]]; then
        matched=1
        break
      fi
    done
    if ((matched == 0)); then
      echo "error: AVD '$avd' not found. Available AVDs:" >&2
      printf '  - %s\n' "${avds[@]}" >&2
      return 1
    fi
  else
    avd=${avds[0]}
  fi

  echo "Starting AVD '$avd' (with -no-boot-anim)..."
  exec "$emulator_bin" -avd "$avd" -no-boot-anim "$@"
}

cmd_reverse() {
  local adb_bin
  if ! adb_bin=$(find_tool adb); then
    echo "error: 'adb' not found. Run './deploy/android-emulator.sh check' and see knowledge/android-testing.md." >&2
    return 1
  fi

  local -a ports=("$@")
  if ((${#ports[@]} == 0)); then
    ports=(8000)
  fi

  local port
  for port in "${ports[@]}"; do
    if [[ ! "$port" =~ ^[1-9][0-9]{0,4}$ ]] || ((10#$port > 65535)); then
      echo "error: invalid port '$port' (expected decimal 1-65535 without leading zeros)." >&2
      return 2
    fi
  done

  local ready_emulators
  ready_emulators=$("$adb_bin" devices | awk 'NR > 1 && $1 ~ /^emulator-/ && $2 == "device" { print $1 }')
  if [[ -z "$ready_emulators" ]]; then
    echo "error: no online Android emulator detected." >&2
    echo "Start an emulator first ('./deploy/android-emulator.sh start') and wait for it to boot." >&2
    return 1
  fi

  for port in "${ports[@]}"; do
    "$adb_bin" -e reverse "tcp:$port" "tcp:$port" >/dev/null
    echo "Reversed emulator tcp:$port -> host tcp:$port  |  Open in Android Chrome: http://localhost:$port"
  done
  echo "Inspect in desktop Chrome: chrome://inspect/#devices"
  echo "When finished, remove forwards with: ./deploy/android-emulator.sh unreverse"
}

cmd_unreverse() {
  local adb_bin
  if ! adb_bin=$(find_tool adb); then
    echo "error: 'adb' not found. Run './deploy/android-emulator.sh check' and see knowledge/android-testing.md." >&2
    return 1
  fi

  local ready_emulators
  ready_emulators=$("$adb_bin" devices | awk 'NR > 1 && $1 ~ /^emulator-/ && $2 == "device" { print $1 }')
  if [[ -z "$ready_emulators" ]]; then
    echo "error: no online Android emulator detected." >&2
    return 1
  fi

  "$adb_bin" -e reverse --remove-all >/dev/null
  echo "Removed all ADB reverse port forwards on the emulator."
}

main() {
  local cmd=${1:-help}
  if (($# > 0)); then
    shift
  fi

  case "$cmd" in
    check) cmd_check "$@" ;;
    list) cmd_list "$@" ;;
    start) cmd_start "$@" ;;
    reverse) cmd_reverse "$@" ;;
    unreverse) cmd_unreverse "$@" ;;
    help | -h | --help) usage ;;
    *)
      echo "error: unknown command '$cmd'" >&2
      echo >&2
      usage >&2
      return 2
      ;;
  esac
}

main "$@"
