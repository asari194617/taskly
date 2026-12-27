#!/usr/bin/env bash
set -euo pipefail

# Use the release's Compose environment from infra/ and avoid concurrent startup.
for service in airflow-webserver airflow-dag-processor airflow-scheduler; do
  docker compose up -d --no-deps --wait --wait-timeout 600 --no-build "$service"
done
