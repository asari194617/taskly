#!/usr/bin/env bash
set -euo pipefail

network=
cleanup_tool() {
  if [[ -n "$network" ]]; then
    docker rm -f "$network-mysql" >/dev/null 2>&1 || true
    docker network rm "$network" >/dev/null 2>&1 || true
  fi
}
# shellcheck source=.github/scripts/atlas-pr-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/atlas-pr-common.sh"

command=${1:?Expected plan or apply}
[[ $command == plan || $command == apply ]] || fail 'Unknown Atlas command.'
[[ ${ATLAS_SSH_HOST:-} =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ &&
   ${ATLAS_SSH_USER:-} =~ ^[A-Za-z_][A-Za-z0-9_-]*$ &&
   ${ATLAS_SSH_PORT:-} =~ ^[1-9][0-9]{0,4}$ && "$ATLAS_SSH_PORT" -le 65535 &&
   ${ATLAS_SSH_HOST_KEY:-} =~ ^(ssh-ed25519|ssh-mldsa44-ed25519)[[:blank:]][A-Za-z0-9+/]+={0,2}$ &&
   -n ${ATLAS_SSH_PLAN_KEY:-} ]] || fail 'Configure the Atlas SSH access in the GitHub Environment.'
host_key_algorithm=${ATLAS_SSH_HOST_KEY%%[[:blank:]]*}
printf 'taskly-atlas %s\n' "$ATLAS_SSH_HOST_KEY" > "$temp/known_hosts"
ssh-keygen -lf "$temp/known_hosts" >/dev/null || fail 'Invalid Atlas SSH host key.'
printf '%s\n' "$ATLAS_SSH_PLAN_KEY" > "$temp/ssh-plan"
if [[ $command == apply ]]; then
  [[ -n ${ATLAS_SSH_APPLY_KEY:-} ]] || fail 'Configure the Atlas apply SSH key.'
  printf '%s\n' "$ATLAS_SSH_APPLY_KEY" > "$temp/ssh-apply"
fi
unset ATLAS_SSH_PLAN_KEY ATLAS_SSH_APPLY_KEY

ssh_atlas() {
  local role=$1
  ssh -F /dev/null -T -i "$temp/ssh-$role" -p "$ATLAS_SSH_PORT" \
    -o BatchMode=yes -o IdentitiesOnly=yes -o IdentityAgent=none \
    -o StrictHostKeyChecking=yes -o HostKeyAlias=taskly-atlas -o "HostKeyAlgorithms=$host_key_algorithm" \
    -o UserKnownHostsFile="$temp/known_hosts" -o GlobalKnownHostsFile=/dev/null \
    -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    "$ATLAS_SSH_USER@$ATLAS_SSH_HOST"
}

schema="$GITHUB_WORKSPACE/proposal/apps/server/schema.sql"
[[ -f "$schema" && "$(realpath "$schema")" == "$(realpath "$GITHUB_WORKSPACE")/proposal/apps/server/schema.sql" ]] ||
  fail 'The PR must provide apps/server/schema.sql as a regular file.'
guard="$GITHUB_WORKSPACE/workflow/infra/ops/deploy-state.sh"
config="$GITHUB_WORKSPACE/workflow/atlas.hcl"
base_schema="$GITHUB_WORKSPACE/workflow/apps/server/schema.sql"
cmp -s "$config" "$GITHUB_WORKSPACE/proposal/atlas.hcl" ||
  fail 'Atlas configuration changes require separate schema maintenance.'

mkdir -p "$temp/workspace/apps/server"
cp "$config" "$temp/workspace/"
cp "$schema" "$temp/workspace/apps/server/"

digest_file() {
  sha256sum "$1" | cut -d' ' -f1
}

dump_digest() {
  sed -E 's/AUTO_INCREMENT=[0-9]+ //g' | sha256sum | cut -d' ' -f1
}

check_revision
sha=$(digest_file "$schema")
if [[ $sha == "$(digest_file "$base_schema")" ]]; then
  [[ $command == plan ]] || fail 'This PR does not change the schema source.'
  mark_no_changes
  exit 0
fi

if [[ $command == apply ]]; then
  gpg_plan --decrypt --output "$temp/approved.sql" "$artifact/plan.sql.gpg" ||
    fail 'Could not decrypt the saved Atlas plan. Check ATLAS_PLAN_KEY and request a new plan.'
  gpg_plan --decrypt --output "$temp/approved-target" "$artifact/target.gpg" ||
    fail 'Could not verify the saved Atlas target. Request a new plan.'
fi

ssh_atlas plan </dev/null | head -c 8388609 > "$temp/snapshot" ||
  fail 'Could not retrieve the bounded production schema snapshot.'
[[ $(wc -c < "$temp/snapshot") -le 8388608 ]] || fail 'The production schema snapshot is too large.'
IFS=$'\t' read -r baseline before uuid database charset collation config_hash < "$temp/snapshot"
[[ $baseline =~ ^[0-9a-f]{40}$ && $before =~ ^[0-9a-f]{64}$ && $uuid =~ ^[0-9a-f-]{36}$ &&
   $database =~ ^[A-Za-z0-9_]+$ && $database != atlas_dev &&
   $charset =~ ^[a-z0-9_]+$ && $collation =~ ^[a-z0-9_]+$ ]] || fail 'Invalid production schema snapshot.'
[[ $config_hash == "$(digest_file "$config")" ]] || fail 'Atlas configuration differs from production.'
tail -n +2 "$temp/snapshot" > "$temp/schema.sql"
[[ $(dump_digest < "$temp/schema.sql") == "$before" ]] || fail 'The production schema snapshot checksum differs.'

network="taskly-atlas-${GITHUB_RUN_ID:-local}-$$"
docker network create "$network" >"$temp/docker.log" 2>&1 || fail 'Could not create the Atlas Docker network.'
start_mysql() {
  docker run -d --name "$network-mysql" --network "$network" --network-alias atlas-mysql \
    --tmpfs /var/lib/mysql -e MYSQL_ALLOW_EMPTY_PASSWORD=yes mysql:8.4 \
    >>"$temp/docker.log" 2>&1 || return 1
  local attempt
  for ((attempt = 0; attempt < 60; attempt++)); do
    if docker exec "$network-mysql" mysql --protocol=TCP -h 127.0.0.1 -uroot -e 'SELECT 1' \
      >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

run_mysql() {
  docker exec -i "$network-mysql" mysql -uroot --binary-mode --batch --skip-reconnect "$@" 2>"$temp/mysql.log"
}

clone_digest() {
  local dump
  dump=$(docker exec "$network-mysql" mysqldump -uroot --no-data --no-tablespaces --skip-comments --skip-dump-date "$database" \
    2>"$temp/mysql.log") || return 1
  [[ -n $dump ]] || return 1
  printf '%s\n' "$dump" | bash "$guard" atlas-digest
}

plan_sql() {
  docker run --rm --network "$network" -v "$temp/workspace:/workspace:ro" -w /workspace \
    -e ATLAS_DEV_URL=mysql://root@atlas-mysql:3306/atlas_dev arigaio/atlas:1.3.3-community-alpine \
    schema apply --env taskly --url "mysql://root@atlas-mysql:3306/$1" --dry-run \
    --format '{{ range .Changes.Pending }}{{ .Cmd }};{{ "\n" }}{{ end }}' 2>"$temp/atlas.log"
}

publish_review_sql() {
  if [[ ! -s $temp/current.sql ]]; then
    echo 'review_mode=empty' >>"$GITHUB_OUTPUT"
    return
  fi

  # The public result must be reproducible without a copy of the production schema.
  if docker rm -f "$network-mysql" >>"$temp/docker.log" 2>&1 &&
    start_mysql &&
    run_mysql -e 'CREATE DATABASE atlas_review; CREATE DATABASE atlas_dev' &&
    run_mysql atlas_review < "$base_schema" &&
    plan_sql atlas_review > "$temp/review.sql" &&
    cmp -s "$temp/review.sql" "$temp/current.sql"; then
    if [[ $(wc -c < "$temp/review.sql") -le 16384 ]]; then
      printf 'review_mode=inline\nreview_sql=%s\n' "$(base64 -w0 < "$temp/review.sql")" >>"$GITHUB_OUTPUT"
    else
      cp "$temp/review.sql" "$artifact/review.sql"
      echo 'review_mode=download' >>"$GITHUB_OUTPUT"
    fi
  fi
}

start_mysql || fail 'Could not start the disposable MySQL server for Atlas.'
run_mysql -e "CREATE DATABASE \`$database\` CHARACTER SET $charset COLLATE $collation; CREATE DATABASE atlas_dev" ||
  fail 'Could not create the Atlas databases.'
run_mysql "$database" < "$temp/schema.sql" || fail 'Could not restore the schema snapshot on the runner.'
[[ $(clone_digest) == "$(bash "$guard" atlas-digest < "$temp/schema.sql")" ]] || fail 'The disposable MySQL schema does not match production.'
plan_sql "$database" > "$temp/current.sql" || fail 'Atlas could not calculate the schema diff on the runner.'

if grep -Eiq '\b(DROP|MODIFY[[:space:]]+COLUMN|CHANGE[[:space:]]+COLUMN|RENAME)\b' "$temp/current.sql"; then
  fail 'The Atlas plan contains a destructive change. Use the schema maintenance procedure.'
fi
if [[ -s $temp/current.sql ]]; then
  run_mysql "$database" < "$temp/current.sql" || fail 'The Atlas plan failed on the disposable schema.'
fi
after=$(clone_digest) || fail 'Could not verify the result of the Atlas SQL.'
printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$baseline" "$before" "$uuid" "$after" "$sha" "$config_hash" \
  "$(digest_file "$temp/current.sql")" > "$temp/current-target"

check_revision
if [[ $command == plan ]]; then
  gpg_plan --symmetric --cipher-algo AES256 --output "$artifact/plan.sql.gpg" "$temp/current.sql" ||
    fail 'Could not encrypt the Atlas plan.'
  gpg_plan --symmetric --cipher-algo AES256 --output "$artifact/target.gpg" "$temp/current-target" ||
    fail 'Could not encrypt the Atlas target.'
  publish_review_sql
  echo 'changes=true' >>"$GITHUB_OUTPUT"
else
  cmp -s "$temp/approved-target" "$temp/current-target" ||
    fail 'The Atlas target or tested result differs from the saved plan.'
  cmp -s "$temp/approved.sql" "$temp/current.sql" ||
    fail 'The Atlas schema diff changed. Request and review a new plan.'
  GH_TOKEN="$github_token" node "$GITHUB_WORKSPACE/workflow/.github/scripts/atlas-apply-policy.cjs"
  cat "$temp/approved-target" "$temp/approved.sql" | ssh_atlas apply ||
    fail 'Atlas apply did not finish. Inspect production and the receipt before requesting a new plan.'
fi
