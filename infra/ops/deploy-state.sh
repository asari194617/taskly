#!/usr/bin/env bash
# Run from the release checkout over SSH before any host write, and after health checks.
set -euo pipefail

hash_input() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | cut -d' ' -f1
  else
    shasum -a 256 | cut -d' ' -f1
  fi
}

atlas_schema_digest() {
  # Reloading SHOW CREATE can make an implied column charset explicit.
  # A collation already names its charset, so both spellings define the same column.
  LC_ALL=C awk '
    {
      gsub(/AUTO_INCREMENT=[0-9]+ /, "")
      if (match($0, /^  `[^`]+` ((var)?char\([0-9]+\)|(tiny|medium|long)?text) CHARACTER SET [a-z0-9]+ COLLATE [a-z0-9]+_/)) {
        match($0, / CHARACTER SET [a-z0-9]+ COLLATE [a-z0-9]+_/)
        split(substr($0, RSTART, RLENGTH), clause, " ")
        if (index(clause[5], clause[3] "_") == 1) {
          sub(/ CHARACTER SET [a-z0-9]+ COLLATE /, " COLLATE ")
        }
      }
      print
    }' | hash_input
}

action=${1:?deployment or Atlas action required}
if [[ $action == atlas-digest ]]; then
  [[ $# == 1 ]] || exit 2
  atlas_schema_digest
  exit
fi
workdir=${2:?production workdir required}
release=${3-}
expected_baseline=${4-}
expected_digest=${5-}
batch_changed=${6-}
scheduler_target=${7-}
if [[ $action == recovery-baseline || $action == atlas-plan || $action == atlas-apply ]]; then
  [[ $# == 2 ]] || { echo 'Unexpected recovery baseline arguments' >&2; exit 1; }
else
  [[ $# -le 7 && $release =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid deployment guard arguments' >&2; exit 1; }
fi
if [[ -n $expected_baseline || -n $expected_digest ]]; then
  [[ ( $action == begin || $action == complete ) && $expected_baseline =~ ^[0-9a-f]{40}$ && $expected_digest =~ ^[0-9a-f]{64}$ ]] || {
    echo 'Invalid expected deployment baseline' >&2; exit 1;
  }
fi
if [[ -n $batch_changed ]]; then
  [[ $action == begin && $batch_changed =~ ^(true|false)$ ]] || { echo 'Invalid scheduler change flag' >&2; exit 1; }
fi
if [[ -n $scheduler_target ]]; then
  [[ $action == begin && $scheduler_target == dagu ]] || { echo 'Invalid scheduler target' >&2; exit 1; }
fi
[[ -d $workdir/infra && -f $workdir/infra/.env ]] || {
  echo 'Production Compose directory or environment is missing' >&2; exit 1;
}
state_file=$workdir/.deploy-state
atlas_receipt=$workdir/.atlas-schema-release
cd "$workdir/infra"
export COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
if [[ -f docker-compose.dagu.yml && -f docker-compose.dagu.prod.yml ]]; then
  COMPOSE_FILE+=:docker-compose.dagu.yml:docker-compose.dagu.prod.yml
fi

fail() {
  echo "Production deployment guard: $*; inspect the host and follow docs/operations/recovery-drill.md before retrying" >&2
  exit 1
}

# Use the running container image, never the release tag from an environment file.
running_sha() {
  local service=$1 id image sha status health
  id=$(docker compose ps -q "$service") || fail "cannot inspect $service"
  [[ -n $id ]] || fail "$service has no container"
  image=$(docker inspect --format '{{.Config.Image}}' "$id") || fail "cannot inspect $service image"
  [[ $image =~ ^ghcr\.io/asari194617/taskly/[^:]+:([0-9a-f]{40})$ ]] || fail "$service has an unexpected image: $image"
  sha=${BASH_REMATCH[1]}
  status=$(docker inspect --format '{{.State.Status}}' "$id") || fail "cannot inspect $service status"
  health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id") || fail "cannot inspect $service health"
  [[ $status == running && ( $health == healthy || $health == none ) ]] || fail "$service is $status/$health"
  printf '%s\n' "$sha"
}

application_sha() {
  local expected='' actual service
  for service in server email-compose mcp; do
    actual=$(running_sha "$service") || return 1
    [[ -z $expected || $actual == "$expected" ]] || fail "core application images have mixed release SHAs"
    expected=$actual
  done
  printf '%s\n' "$expected"
}

airflow_sha() {
  local expected='' actual service
  for service in airflow-webserver airflow-scheduler airflow-dag-processor; do
    actual=$(running_sha "$service") || return 1
    [[ -z $expected || $actual == "$expected" ]] || fail "Airflow images have mixed release SHAs"
    expected=$actual
  done
  printf '%s\n' "$expected"
}

dagu_running() {
  [[ $COMPOSE_FILE == *:docker-compose.dagu.prod.yml ]] &&
    [[ -n $(docker compose ps -q dagu) ]]
}

scheduler_sha() {
  if dagu_running; then
    [[ -z $(docker compose ps -q airflow-scheduler) ]] || fail 'both Dagu and Airflow schedulers are running'
    require_healthy_service dagu
    running_sha dagu
  else
    airflow_sha
  fi
}

deployment_images() {
  local application scheduler
  application=$(application_sha) || return 1
  scheduler=$(scheduler_sha) || return 1
  printf 'application=%s scheduler=%s\n' "$application" "$scheduler"
}

dump_schema() {
  docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump -uroot --no-data --no-tablespaces --skip-comments --skip-dump-date "$MYSQL_DATABASE"' </dev/null
}

hash_schema() {
  [[ -n $1 ]] || fail 'application schema is empty'
  # AUTO_INCREMENT reflects row inserts, not schema changes.
  printf '%s\n' "$1" | sed -E 's/AUTO_INCREMENT=[0-9]+ //g' | hash_input
}


schema_digest() {
  local schema
  schema=$(dump_schema) || fail 'cannot inspect application schema'
  hash_schema "$schema"
}

legacy_migration_digest() {
  local names
  names=$(docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --batch --skip-column-names "$MYSQL_DATABASE" -e "SELECT name FROM migrations ORDER BY name"' </dev/null) || fail 'cannot read legacy application migrations'
  [[ -n $names ]] || fail 'legacy application migrations are empty'
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s\n' "$names" | sha256sum | cut -d' ' -f1
  else
    printf '%s\n' "$names" | shasum -a 256 | cut -d' ' -f1
  fi
}

read_state() {
  [[ -f $state_file && ! -L $state_file ]] || fail 'deployment state is missing or a symlink'
  [[ $(wc -c < "$state_file") -le 1024 ]] || fail 'deployment state is oversized'
  state=()
  while IFS= read -r line; do state+=("$line"); done < "$state_file"
  [[ ${#state[@]} == 4 || ( ${#state[@]} == 5 && ${state[4]} == schema-v1 ) || ( ${#state[@]} == 6 && ${state[4]} == schema-v2 && ${state[5]} =~ ^[0-9a-f]{40}$ ) ]] || fail 'deployment state is malformed'
  [[ ${state[0]} == committed || ${state[0]} == in_progress ]] || fail 'deployment state has an invalid phase'
  [[ ${state[1]} =~ ^[0-9a-f]{40}$ && ${state[2]} =~ ^[0-9a-f]{40}$ && ${state[3]} =~ ^[0-9a-f]{64}$ ]] || fail 'deployment state has invalid values'
  state_version=legacy-migrations
  [[ ${#state[@]} == 4 ]] || state_version=${state[4]}
}

require_healthy_service() {
  local service=$1 id status health
  id=$(docker compose ps -q "$service") || fail "cannot inspect $service"
  [[ -n $id ]] || fail "$service has no container"
  status=$(docker inspect --format '{{.State.Status}}' "$id") || fail "cannot inspect $service status"
  health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id") || fail "cannot inspect $service health"
  [[ $status == running && $health == healthy ]] || fail "$service is $status/$health"
}

source_digest() {
  local relative=$1 path=$workdir component
  local -a components
  IFS=/ read -r -a components <<< "$relative"
  for component in "${components[@]}"; do
    path="$path/$component"
    [[ ! -L $path ]] || fail 'schema source has a symlinked path component'
  done
  [[ -f $path ]] || fail 'schema source is missing'
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$path" | cut -d' ' -f1
  else
    shasum -a 256 "$path" | cut -d' ' -f1
  fi
}

write_state() {
  local temp scheduler=${5-}
  temp=$(mktemp "$workdir/.deploy-state.XXXXXXXX")
  chmod 600 "$temp"
  if [[ -n $scheduler ]]; then
    printf '%s\n%s\n%s\n%s\nschema-v2\n%s\n' "$1" "$2" "$3" "$4" "$scheduler" > "$temp"
  else
    printf '%s\n%s\n%s\n%s\nschema-v1\n' "$1" "$2" "$3" "$4" > "$temp"
  fi
  mv -f "$temp" "$state_file"
}

require_private_file() {
  local file=$1 mode
  [[ -f $file && ! -L $file && -O $file ]] || fail "invalid owner or type for ${file##*/}"
  mode=$(stat -c %a "$file" 2>/dev/null || stat -f %Lp "$file")
  [[ $mode == 600 ]] || fail "${file##*/} must have mode 0600"
}

read_atlas_receipt() {
  local line
  applied_schema=
  [[ -e $atlas_receipt || -L $atlas_receipt ]] || return 0
  require_private_file "$atlas_receipt"
  [[ $(wc -c < "$atlas_receipt") -le 256 ]] || fail 'oversized Atlas receipt'
  local -a receipt=()
  while IFS= read -r line || [[ -n $line ]]; do receipt+=("$line"); done < "$atlas_receipt"
  [[ ${#receipt[@]} == 4 && ${receipt[0]} =~ ^[0-9a-f]{40}$ &&
     ${receipt[1]} =~ ^[0-9a-f]{64}$ && ${receipt[2]} =~ ^[0-9a-f]{64}$ &&
     ${receipt[3]} =~ ^[0-9a-f]{64}$ ]] || fail 'malformed Atlas receipt'
  [[ ${receipt[0]} == "${state[1]}" ]] || return 0
  [[ ${receipt[2]} == "$digest" ]] || fail 'running database differs from the Atlas receipt'
  if [[ ${state[0]} == committed ]]; then
    [[ ${receipt[1]} == "${state[3]}" ]] || fail 'Atlas receipt does not match the committed schema'
  fi
  applied_schema=${receipt[3]}
}

read_committed() {
  read_state
  [[ ${state[0]} == committed && ${state[1]} == "${state[2]}" &&
     ( $state_version == schema-v1 || $state_version == schema-v2 ) ]] || fail 'an owned committed schema baseline is required'
  require_private_file "$state_file"
  for service in server email-compose mcp db redis; do require_healthy_service "$service"; done
  current=$(application_sha)
  scheduler=$(scheduler_sha)
  [[ $current == "${state[1]}" ]] || fail 'running SHA differs from the last successful deployment'
  if [[ $state_version == schema-v2 ]]; then
    [[ $scheduler == "${state[5]}" ]] || fail 'running scheduler SHA differs from the last successful deployment'
  fi
}

print_baseline() {
  local target=$1 atlas_field='' sql_source atlas_source
  sql_source=$(source_digest 'apps/server/schema.sql')
  atlas_source=$(source_digest 'atlas.hcl')
  if [[ -n $applied_schema ]]; then atlas_field=',"atlas_schema":"'"$applied_schema"'"'; fi
  printf '{"version":1,"target_sha":"%s","baseline_sha":"%s","database_digest":"%s","sources":{"apps/server/schema.sql":"%s","atlas.hcl":"%s"}%s}\n' \
    "$target" "${state[1]}" "$digest" "$sql_source" "$atlas_source" "$atlas_field"
}

atlas_snapshot() {
  read_committed
  schema=$(dump_schema) || fail 'cannot inspect application schema'
  digest=$(hash_schema "$schema")
  read_atlas_receipt
  [[ -z $applied_schema ]] || fail 'an applied Atlas schema is waiting for its production release'
  [[ $digest == "${state[3]}" ]] || fail 'running database schema differs from the last successful deployment'
  metadata=$(docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --batch --skip-column-names "$MYSQL_DATABASE" -e "SELECT @@server_uuid, DATABASE(), @@character_set_database, @@collation_database"' </dev/null)
  IFS=$'\t' read -r db_uuid database charset collation <<< "$metadata"
  [[ $db_uuid =~ ^[0-9a-f-]{36}$ && $database =~ ^[A-Za-z0-9_]+$ &&
     $charset =~ ^[a-z0-9_]+$ && $collation =~ ^[a-z0-9_]+$ ]] || fail 'invalid MySQL target metadata'
  atlas_config=$(source_digest atlas.hcl)
}

case "$action" in
  schema-baseline)
    # This mode is streamed from the reviewed checkout before rsync. It never
    # writes a marker, invokes Atlas, or starts/recreates a container.
    read_committed
    digest=$(schema_digest)
    read_atlas_receipt
    [[ -n $applied_schema || $digest == "${state[3]}" ]] || fail 'running database schema differs from the last successful deployment'
    print_baseline "$release"
    ;;
  atlas-plan)
    atlas_snapshot
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n%s\n' "$current" "$digest" "$db_uuid" "$database" "$charset" "$collation" "$atlas_config" "$schema"
    ;;
  atlas-apply)
    IFS=$'\t' read -r plan_baseline plan_digest plan_uuid planned_after desired_schema plan_config plan_sql_digest
    [[ $planned_after =~ ^[0-9a-f]{64}$ && $desired_schema =~ ^[0-9a-f]{64}$ &&
       $plan_sql_digest =~ ^[0-9a-f]{64}$ ]] || fail 'invalid Atlas apply request'
    umask 077
    sql=$(mktemp)
    receipt_temp=
    trap 'rm -f -- "$sql" "${receipt_temp:-}"' EXIT
    head -c 1048577 > "$sql"
    [[ $(wc -c < "$sql") -le 1048576 && $(hash_input < "$sql") == "$plan_sql_digest" ]] || fail 'invalid Atlas SQL payload'
    atlas_snapshot
    [[ $current == "$plan_baseline" && $digest == "$plan_digest" &&
       $db_uuid == "$plan_uuid" && $atlas_config == "$plan_config" ]] || fail 'the approved Atlas target or schema changed before apply'
    [[ $(source_digest 'apps/server/schema.sql') != "$desired_schema" ]] || fail 'Atlas requires a changed application schema source'
    if [[ -s $sql ]]; then
      docker compose exec -T db sh -ec 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" --binary-mode --batch --skip-reconnect --local-infile=0 "$MYSQL_DATABASE"' < "$sql" >/dev/null 2>&1 ||
        fail 'Atlas SQL failed; inspect MySQL for partial DDL'
    fi
    applied=$(dump_schema) || fail 'cannot inspect applied schema'
    applied_digest=$(hash_schema "$applied")
    [[ $(printf '%s\n' "$applied" | atlas_schema_digest) == "$planned_after" ]] || fail 'applied database schema differs from the tested Atlas result'
    receipt_temp=$(mktemp "$workdir/.atlas-schema-release.XXXXXXXX")
    printf '%s\n' "$current" "$digest" "$applied_digest" "$desired_schema" > "$receipt_temp"
    mv -f "$receipt_temp" "$atlas_receipt"
    printf 'Recorded the verified Atlas application for the pending deployment.\n'
    ;;
  recovery-baseline)
    # This mode identifies the one unfinished schema-v2 release without taking
    # user input or changing the host. The caller must independently verify the
    # returned immutable Git revision before requesting completion.
    read_state
    [[ ${state[0]} == in_progress && $state_version == schema-v2 && -O $state_file ]] || fail 'an owned unfinished schema-v2 deployment is required'
    mode=$(stat -c %a "$state_file" 2>/dev/null || stat -f %Lp "$state_file")
    [[ $mode == 600 ]] || fail 'unfinished deployment state must have mode 0600'
    for service in server email-compose mcp db redis; do require_healthy_service "$service"; done
    if ! dagu_running; then
      for service in airflow-webserver airflow-scheduler airflow-dag-processor; do require_healthy_service "$service"; done
    fi
    current=$(application_sha)
    scheduler=$(scheduler_sha)
    digest=$(schema_digest)
    [[ $current == "${state[2]}" && $scheduler == "${state[5]}" && $digest == "${state[3]}" ]] || fail 'unfinished release does not match healthy running application, scheduler and schema state'
    read_atlas_receipt
    print_baseline "${state[2]}"
    ;;
  begin)
    if [[ -e $state_file ]]; then
      read_state
      if [[ ${state[0]} == in_progress ]]; then
        # A failed run may have stopped Airflow or changed the schema. Show the
        # observed state, but never infer that an automatic retry is safe.
        observed_sha=$(deployment_images 2>&1) || observed_sha="unhealthy or inconsistent: $observed_sha"
        observed_schema=$(schema_digest 2>&1) || observed_schema="unavailable: $observed_schema"
        fail "previous deployment of ${state[2]} is unfinished (last known SHA ${state[1]}, current images: $observed_sha, current schema: $observed_schema)"
      fi
    fi
    current=$(application_sha)
    scheduler=$(scheduler_sha)
    digest=$(schema_digest)
    if [[ -e $state_file && $state_version == schema-v2 ]]; then
      [[ $scheduler == "${state[5]}" ]] || fail 'running scheduler SHA differs from the last successful deployment'
    fi
    if [[ -n $expected_baseline ]]; then
      [[ $current == "$expected_baseline" && $digest == "$expected_digest" ]] || fail 'verified schema baseline changed before deployment'
      [[ -e $state_file && ( $state_version == schema-v1 || $state_version == schema-v2 ) && ${state[0]} == committed ]] || fail 'verified schema baseline is no longer committed'
      for service in server email-compose mcp db redis; do require_healthy_service "$service"; done
    fi
    if [[ -e $state_file ]]; then
      applied_schema=
      if [[ -n $expected_baseline ]]; then read_atlas_receipt; fi
      recorded_digest=$digest
      if [[ $state_version == legacy-migrations ]]; then
        recorded_digest=$(legacy_migration_digest)
      fi
      [[ $current == "${state[1]}" && ( -n $applied_schema || $recorded_digest == "${state[3]}" ) ]] || fail 'running SHA or database schema differs from the last successful deployment'
    fi
    desired_scheduler=$scheduler
    if [[ $batch_changed == true ]] || { [[ $scheduler_target == dagu ]] && ! dagu_running; }; then
      desired_scheduler=$release
    fi
    write_state in_progress "$current" "$release" "$digest" "$desired_scheduler"
    echo "Deployment started: current=$current target=$release scheduler=$scheduler schema_digest=$digest"
    ;;
  complete)
    read_state
    [[ ${state[0]} == in_progress && ${state[2]} == "$release" ]] || fail 'deployment marker does not match this release'
    current=$(application_sha)
    [[ $current == "$release" ]] || fail "running SHA $current differs from target $release"
    scheduler=$(scheduler_sha)
    if [[ $state_version == schema-v2 ]]; then
      [[ $scheduler == "${state[5]}" ]] || fail "running scheduler SHA $scheduler differs from target ${state[5]}"
    fi
    digest=$(schema_digest)
    if [[ -n $expected_baseline ]]; then
      [[ ( $state_version == schema-v1 || $state_version == schema-v2 ) && ${state[1]} == "$expected_baseline" && ${state[3]} == "$expected_digest" && $digest == "$expected_digest" ]] || fail 'deployment changed its verified database schema'
    fi
    write_state committed "$release" "$release" "$digest" "$scheduler"
    echo "Deployment complete: sha=$release scheduler=$scheduler schema_digest=$digest"
    ;;
  *) echo 'Unrecognized deployment or Atlas action' >&2; exit 2 ;;
esac
