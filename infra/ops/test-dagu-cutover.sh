#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT

cat >"$temp/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
printf '%s %s\n' "${TASKLY_DAGU_JOBS_ENABLED:-unset}" "$*" >> "$CALLS"
case "$1 $2 ${3-}" in
  'compose ps -q')
    if [[ $4 == airflow-scheduler && ! -f $STOPPED ]]; then echo airflow-id; fi
    ;;
  'compose run --rm') ;;
  'compose exec -T')
    if [[ $4 == db ]]; then
      if [[ -f $STOPPED ]]; then echo "$AFTER_RUNS"; else echo "$BEFORE_RUNS"; fi
    fi
    ;;
  'compose stop --timeout') touch "$STOPPED" ;;
  'compose stop dagu') ;;
  'compose start airflow-webserver') rm "$STOPPED" ;;
  'compose up -d') [[ $START_OK == 1 ]] ;;
  *) echo "Unexpected Docker command: $*" >&2; exit 1 ;;
esac
MOCK
chmod +x "$temp/docker"
export PATH="$temp:$PATH" CALLS="$temp/calls" STOPPED="$temp/stopped"

run_case() {
  local before=$1 after=$2 ok=$3
  rm -f "$CALLS" "$STOPPED"
  BEFORE_RUNS=$before AFTER_RUNS=$after START_OK=$ok "$root/infra/ops/start-dagu-services.sh"
}

run_case 0 0 1
grep -q '^0 compose run --rm' "$CALLS"
grep -q '^1 compose up -d .* dagu$' "$CALLS"
grep -q '^1 compose exec -T dagu' "$CALLS"
test -f "$STOPPED"

if run_case 1 0 1; then
  echo 'Active Airflow run did not block cutover' >&2
  exit 1
fi
if grep -q '^1 compose stop' "$CALLS"; then exit 1; fi

if run_case 0 1 1; then
  echo 'Airflow run admitted during shutdown did not block cutover' >&2
  exit 1
fi
grep -q '^1 compose start airflow-webserver airflow-dag-processor airflow-scheduler' "$CALLS"
if grep -q '^1 compose up' "$CALLS"; then exit 1; fi

if run_case 0 0 0; then
  echo 'Dagu failure returned success' >&2
  exit 1
fi
grep -q '^1 compose stop dagu' "$CALLS"
grep -q '^1 compose start airflow-webserver airflow-dag-processor airflow-scheduler' "$CALLS"
test ! -f "$STOPPED"
echo 'Dagu cutover tests passed'
