#!/usr/bin/env bash
# Build the image and exercise it through compose.yaml with throwaway settings and data.
# Needs docker (with compose), curl, and python3; no sudo, no Tailscale, no OpenRouter, no Firebase.
# Set JACOB_IMAGE to tag the built image and keep it afterwards.
set -euo pipefail
umask 022

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
project="jacob-smoke-$$-$RANDOM"
keep_image=${JACOB_IMAGE:+yes}
image=${JACOB_IMAGE:-jacob-server:$project}
# Variables from the caller's shell would override the throwaway env file.
for name in $(compgen -e); do
  case $name in JACOB_* | TS_* | TZ) unset "$name" ;; esac
done

tmp=$(mktemp -d)
step="setup"

compose() {
  docker compose -p "$project" --project-directory "$root" --env-file "$tmp/env" \
    -f "$root/compose.yaml" -f "$tmp/override.yaml" "$@"
}

cleanup() {
  status=$?
  trap - EXIT
  if ((status != 0)); then
    echo "SMOKE FAILED during: $step (exit $status)" >&2
    compose logs --no-color --tail 40 >&2 || true
  fi
  docker rm -f "$project-placeholder" >/dev/null 2>&1 || true
  compose down -v --remove-orphans --timeout 10 >/dev/null 2>&1 || true
  # Ledger and backup subdirectories are owned by the container user.
  if [[ -d $tmp/data && -d $tmp/backups ]]; then
    docker run --rm --network none -v "$tmp/data:/data" -v "$tmp/backups:/backups" "$image" \
      sh -c 'rm -rf /data/ledgers /backups/*' >/dev/null 2>&1 || true
  fi
  [[ $keep_image ]] || docker image rm "$image" >/dev/null 2>&1 || true
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

say() {
  step=$1
  echo "== $step"
}

fail() {
  echo "check failed: $*" >&2
  exit 1
}

mkdir "$tmp/data" "$tmp/backups" "$tmp/jwks"
chmod 0777 "$tmp/data" "$tmp/backups"
cat >"$tmp/env" <<ENV
JACOB_FIREBASE_PROJECT_ID=jacob-smoke-test
JACOB_FIREBASE_API_KEY=fake-smoke-api-key
JACOB_FIREBASE_JWKS_URL=http://jwks:9999/jwks.json
JACOB_ALLOW_CUSTOM_ENDPOINTS=true
JACOB_CLASSIFY_GLOBAL_DAILY_LIMIT=3
TS_AUTHKEY=unused-the-tailscale-service-is-not-started
JACOB_DATA_DIR=$tmp/data
JACOB_BACKUP_HOST_DIR=$tmp/backups
JACOB_IMAGE=$image
ENV
cat >"$tmp/override.yaml" <<YAML
services:
  jwks:
    image: $image
    command: ["python", "-m", "http.server", "9999", "--directory", "/jwks"]
    user: "10001:10001"
    read_only: true
    healthcheck: { disable: true }
    volumes:
      - $tmp/jwks:/jwks:ro
  jacob:
    ports: ["127.0.0.1::8787"]
    depends_on:
      - jwks
YAML

say "build the image"
compose build jacob

say "mint ephemeral Firebase test tokens and JWKS"
tokens_json=$(docker run --rm -i --network none "$image" python - <<'PY'
import json, time
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from jacob.firebase_auth import ledger_id_for_uid

project = "jacob-smoke-test"
kid = "smoke-kid-1"
key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
pub = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
pub.update({"kid": kid, "use": "sig", "alg": "RS256"})
now = int(time.time())

def mint(uid, email, verified):
    return jwt.encode(
        {
            "iss": f"https://securetoken.google.com/{project}",
            "aud": project,
            "sub": uid,
            "email": email,
            "email_verified": verified,
            "auth_time": now - 10,
            "iat": now - 10,
            "exp": now + 3600,
        },
        key,
        algorithm="RS256",
        headers={"kid": kid},
    )

print(json.dumps({
    "jwks": {"keys": [pub]},
    "personal_token": mint("smoke-alice", "alice@example.com", True),
    "personal_ledger": ledger_id_for_uid("smoke-alice"),
    "other_token": mint("smoke-bob", "bob@example.com", True),
    "other_ledger": ledger_id_for_uid("smoke-bob"),
    "unverified_token": mint("smoke-unverified", "new@example.com", False),
}))
PY
)

# json EXPRESSION: evaluate a Python expression on the JSON from stdin (as `d`).
json() {
  python3 -I -c 'import json, sys; d = json.load(sys.stdin); print(eval(sys.argv[1]))' "$1"
}

python3 -I -c 'import json, sys; d = json.loads(sys.argv[1]); print(json.dumps(d["jwks"]))' \
  "$tokens_json" >"$tmp/jwks/jwks.json"
token=$(json 'd["personal_token"]' <<<"$tokens_json")
personal_ledger=$(json 'd["personal_ledger"]' <<<"$tokens_json")
other_token=$(json 'd["other_token"]' <<<"$tokens_json")
other_ledger=$(json 'd["other_ledger"]' <<<"$tokens_json")
unverified_token=$(json 'd["unverified_token"]' <<<"$tokens_json")

say "placeholder config refuses to start"
code=0
output=$(timeout 60 docker run --name "$project-placeholder" --network none \
  -e 'JACOB_FIREBASE_PROJECT_ID=FILL_IN' -e 'JACOB_FIREBASE_API_KEY=FILL_IN' "$image" 2>&1) || code=$?
((code != 0 && code != 124)) || fail "server started with placeholder config (exit $code)"
grep -q "JACOB_FIREBASE_PROJECT_ID" <<<"$output" || fail "no JACOB_FIREBASE_PROJECT_ID message: $output"

base=""
start() {
  compose up -d --wait --wait-timeout 90 "$@"
  base="http://$(compose port jacob 8787)"
}

status_of() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@"
}

# sync ENTRIES_JSON: push the rows and pull everything.
sync() {
  curl -fsS --max-time 10 "$base/api/v1/sync" \
    -H "Authorization: Bearer ${2:-$token}" -H "X-Jacob-Ledger: ${3:-$personal_ledger}" \
    -H "Origin: $base" -H "Content-Type: application/json" \
    -d "{\"since\":null,\"server_id\":null,\"changes\":{\"entries\":$1,\"item_mappings\":[]}}"
}

entry() { # deleted updated_at
  printf '{"id":"00000000-0000-4000-8000-000000000001","item":"smoke tea","amount":30,
    "category":null,"confidence":null,"status":"pending","source":"user","payment_method":"cash",
    "occurred_on":"2026-01-31","created_at":"2026-01-31T08:00:00.000Z","updated_at":"%s",
    "deleted":%s,"dedupe_key":null}' "$2" "$1"
}

deleted_flags='[e["deleted"] for e in d["changes"]["entries"] if e["item"] == "smoke tea"]'

say "start server and backup"
start jwks jacob backup

say "health, auth-config, and Firebase authentication"
[[ $(curl -fsS --max-time 10 "$base/health") == '{"status":"ok"}' ]] || fail "/health"
auth_cfg=$(curl -fsS --max-time 10 "$base/api/v1/auth-config")
[[ $(json 'd["projectId"]' <<<"$auth_cfg") == "jacob-smoke-test" ]] || fail "/api/v1/auth-config"
[[ $(status_of -X POST "$base/api/v1/sync") == 401 ]] || fail "no token was not 401"
[[ $(status_of -X POST -H "Authorization: Bearer wrong" "$base/api/v1/sync") == 401 ]] ||
  fail "wrong token was not 401"
[[ $(status_of -X POST -H "Authorization: Bearer $unverified_token" "$base/api/v1/session") == 403 ]] ||
  fail "unverified email was not 403"
[[ $(compose exec -T jacob printenv JACOB_CLASSIFY_GLOBAL_DAILY_LIMIT) == 3 ]] ||
  fail "global classification limit was not passed through"
session_out=$(curl -fsS --max-time 10 -X POST -H "Authorization: Bearer $token" "$base/api/v1/session")
[[ $(json 'd["ledger"]' <<<"$session_out") == "$personal_ledger" ]] || fail "session ledger mismatch"

say "the app is served, and only to its own origin"
page=$(curl -fsS --max-time 10 "$base/")
grep -q '<title>JACOB</title>' <<<"$page" || fail "no app at /: $page"
script=$(grep -o '/assets/[^"]*\.js' <<<"$page" | head -1)
[[ $script && $(status_of "$base$script") == 200 ]] || fail "app script missing: $script"
[[ $(status_of "$base/sw.js") == 200 ]] || fail "no service worker"
[[ $(status_of -X POST -H "Authorization: Bearer $token" -H "Origin: https://evil.example" "$base/api/v1/sync") == 403 ]] ||
  fail "another origin was not 403"

say "sync round trip survives recreation"
server_id=$(sync "[$(entry 0 2026-01-31T08:00:00.000Z)]" | json 'd["server_id"]')
[[ $(sync '[]' "$other_token" "$other_ledger" | json 'len(d["changes"]["entries"])') == 0 ]] || fail "ledger leak"
[[ $(status_of -X POST -H "Authorization: Bearer $other_token" -H "X-Jacob-Ledger: $personal_ledger" "$base/api/v1/sync") == 403 ]] ||
  fail "foreign ledger was not rejected"
start --force-recreate jacob
pulled=$(sync '[]')
[[ $(json "$deleted_flags" <<<"$pulled") == "[0]" ]] || fail "entry lost: $pulled"
[[ $(json 'd["server_id"]' <<<"$pulled") == "$server_id" ]] || fail "server_id changed"

say "uid 10001, read-only root, no capabilities"
for service in jacob backup; do
  compose exec -T "$service" sh -ec '
    test "$(id -u):$(id -g)" = 10001:10001
    grep -Eq "^CapEff:[[:space:]]+0+$" /proc/1/status
    grep -Eq "^NoNewPrivs:[[:space:]]+1$" /proc/1/status
    if touch /app/probe 2>/dev/null; then exit 1; fi
    touch /tmp/probe' || fail "$service hardening"
  id=$(compose ps -q "$service")
  [[ $(docker inspect -f '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}' "$id") == "true [ALL]" ]] ||
    fail "$service is not read-only with all capabilities dropped"
done

say "backup container: no network, no secrets, local time"
[[ $(docker inspect -f '{{.HostConfig.NetworkMode}}' "$(compose ps -q backup)") == none ]] ||
  fail "backup has a network"
compose exec -T backup sh -ec '! env | grep -Eq "^(JACOB_FIREBASE|JACOB_OPENROUTER|TS_)"' ||
  fail "backup container has secrets"
[[ $(compose exec -T backup python -c 'import time; print(time.strftime("%z"))') == +0800 ]] ||
  fail "TZ is not applied"

say "no query strings in the access log"
status_of "$base/health?probe=do-not-log" >/dev/null
logs=$(compose logs --no-color jacob)
grep -q 'GET /health HTTP' <<<"$logs" || fail "no access log"
! grep -q 'do-not-log' <<<"$logs" || fail "query string was logged"

say "backup run"
output=$(compose exec -T backup python backup.py run --ledger "$personal_ledger")
backup_file=$(sed -n 's/^Backup written: //p' <<<"$output")
[[ $backup_file == "/backups/$personal_ledger/jacob-"*.db ]] || fail "no backup: $output"
[[ $(compose exec -T backup stat -c %a "$backup_file") == 600 ]] || fail "backup mode is not 600"
[[ $(compose exec -T backup stat -c %a "/backups/$personal_ledger") == 700 ]] || fail "backup dir mode is not 700"

say "restore"
sync "[$(entry 1 2026-01-31T09:00:00.000Z)]" >/dev/null
backup_id=$(compose ps -q backup)
timeout 30 docker stop -t 20 "$backup_id" >/dev/null
[[ $(docker inspect -f '{{.State.ExitCode}}' "$backup_id") == 0 ]] ||
  fail "backup did not exit cleanly on SIGTERM"
compose stop jacob
compose run --rm -T backup python backup.py restore "$backup_file" --ledger "$personal_ledger" --yes
[[ -z $(compose ps -q --status running jacob) ]] || fail "restore started the server"
start jwks jacob backup
pulled=$(sync '[]')
[[ $(json "$deleted_flags" <<<"$pulled") == "[0]" ]] || fail "restore did not bring the entry back"
[[ $(json 'd["server_id"]' <<<"$pulled") != "$server_id" ]] || fail "server_id was not renewed"

say "importer and accuracy script start"
printf 'date,item,amount,category\n2026-01-30,smoke bento,90,Food\n' >"$tmp/file.csv"
printf 'item,expected_category\nsmoke bento,Food\n' >"$tmp/accuracy.csv"
: >"$tmp/import.toml"
output=$(compose run --rm -T -v "$tmp/file.csv:/import/file.csv:ro" \
  -v "$tmp/import.toml:/import/import.toml:ro" \
  jacob python import_csv.py /import/file.csv --ledger "$personal_ledger" --config /import/import.toml)
grep -q "Added: 1 entries" <<<"$output" || fail "import: $output"
code=0
output=$(compose run --rm -T -v "$tmp/accuracy.csv:/import/accuracy.csv:ro" \
  jacob python accuracy.py /import/accuracy.csv 2>&1) || code=$?
[[ $code == 2 && $output == *"Classification is disabled"* ]] || fail "accuracy: $output"

echo "SMOKE PASSED"
