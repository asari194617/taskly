#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
matrix_script="$script_dir/image-matrix.sh"

assert_services() {
  local expected=$1
  shift
  local actual
  actual=$("$matrix_script" "$@" | jq -r '[.include[].service] | sort | join(",")')
  if [[ "$actual" != "$expected" ]]; then
    echo "expected services '$expected', got '$actual' for paths: $*" >&2
    exit 1
  fi
}

assert_services "mcp" apps/mcp/go.mod
assert_services "airflow,dagu" batches/go.mod
assert_services "airflow" infra/airflow/Dockerfile
assert_services "dagu" infra/dagu/dags/notifications.yaml
assert_services "airflow,dagu,email-compose" apps/email-compose/src/proto/email.proto
assert_services "" infra/dagu/datadog/dashboard.json
assert_services "" infra/docker-compose.yml
assert_services "api,email-compose" apps/server/main.go apps/email-compose/package.json apps/server/Dockerfile
assert_services "airflow,api,dagu,email-compose,mcp" .github/workflows/deploy-prod.yml
assert_services "airflow,api,dagu,email-compose,mcp" --all

echo "image matrix tests passed"
