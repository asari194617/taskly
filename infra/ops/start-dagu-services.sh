#!/usr/bin/env bash
# Called by the production deploy after the core services are ready.
set -Eeuo pipefail

legacy=(airflow-webserver airflow-dag-processor airflow-scheduler)
export TASKLY_DAGU_JOBS_ENABLED=1

running_dagu=$(docker compose ps -q dagu)
running_airflow=$(docker compose ps -q airflow-scheduler)
if [[ -n $running_dagu && -n $running_airflow ]]; then
  echo 'Both schedulers are running. Resolve that conflict before deploying.' >&2
  exit 1
fi

if [[ -n $running_dagu ]] &&
  ! docker compose exec -T dagu dagu ps --format json | jq -e 'type == "array" and length == 0' >/dev/null; then
  echo 'Could not confirm Dagu has no active workflows. Wait before recreating the scheduler.' >&2
  exit 1
fi

if [[ -n $running_airflow ]]; then
  # Check the candidate with scheduling disabled while the old scheduler still owns the jobs.
  TASKLY_DAGU_JOBS_ENABLED=0 docker compose run --rm -T --no-deps --entrypoint sh dagu -ec '
    test -S /var/run/datadog/dsd.socket
    test -w "$BACKUP_DIR"
    test -r "$BACKUP_DIR/.last-verified"
    test ! -d "$DISCORD_DELIVERY_STATE_DIR" || test -w "$DISCORD_DELIVERY_STATE_DIR"
    test -n "$DISCORD_WEBHOOK_URL"
    dagu validate /etc/dagu/dags/*.yaml
    mysqldump --version | grep -q "MySQL Community Server"
  '
  # Ignore a stale run of the paused demo DAG. It has no Taskly side effects
  # and can remain marked running indefinitely in the archived metadata.
  legacy_run_count() {
    docker compose exec -T db sh -ec '
      MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --batch --skip-column-names "$AIRFLOW_META_DATABASE" -e "$1"
    ' sh "SELECT COUNT(*) FROM dag_run r LEFT JOIN dag d ON r.dag_id = d.dag_id
      WHERE r.state IN ('running', 'queued')
      AND NOT (r.dag_id = 'tutorial_example' AND COALESCE(d.is_paused, 0) = 1
        AND COALESCE(r.last_scheduling_decision < UTC_TIMESTAMP() - INTERVAL 1 DAY, 0))" </dev/null
  }
  if [[ $(legacy_run_count) != 0 ]]; then
    echo 'Airflow still has an active or queued run. Wait for it before switching schedulers.' >&2
    exit 1
  fi
  restore_airflow() {
    local status=$?
    trap - ERR
    docker compose stop dagu || exit "$status"
    docker compose start "${legacy[@]}" || true
    exit "$status"
  }
  trap restore_airflow ERR
  docker compose stop --timeout 90 "${legacy[@]}"
  if [[ $(legacy_run_count) != 0 ]]; then
    echo 'Airflow admitted a run during shutdown. Restoring Airflow.' >&2
    false
  fi
fi

docker compose up -d --no-deps --wait --wait-timeout 120 --no-build dagu
test -z "$(docker compose ps -q airflow-scheduler)"
docker compose exec -T dagu sh -ec '
  test "$TASKLY_DAGU_JOBS_ENABLED" = 1
  dagu start /etc/dagu/dags/taskly_smoke.yaml
  dagu status --format json taskly_smoke | grep -q \"succeeded\"
'
trap - ERR
