#!/usr/bin/env bash
set -euo pipefail

: "${EMAIL_COMPOSE_CONTRACT_ADDR:?start the email-compose production smoke server}"

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
(
  cd "$repo/apps/server"
  go test -count=1 -run '^TestEmailComposeContract' -v ./internal/handler
)
(
  cd "$repo/batches"
  go test -count=1 -run '^TestEmailComposeContract' -v ./moderation ./taskly-jobs
)
(
  cd "$repo/batches/notifications/delivery-channels/email"
  go test -count=1 -run '^TestEmailComposeContract' -v .
)
cd "$repo"
"${PYTHON:-python3}" -m unittest discover -v -s infra/airflow/tests -p test_email_compose_contract.py
