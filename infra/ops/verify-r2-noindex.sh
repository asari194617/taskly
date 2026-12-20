#!/usr/bin/env bash
set -euo pipefail

failed=0

probe() {
  local url=$1 expected_status=$2 result
  if ! result=$(curl --silent --show-error --max-time 20 \
    --location --max-redirs 5 --output /dev/null \
    --write-out '%{http_code} %header{x-robots-tag}' "$url"); then
    echo "FAIL $url: request failed" >&2
    failed=1
    return
  fi

  if [[ "$result" != "$expected_status noindex, nofollow" ]]; then
    echo "FAIL $url: $result (expected $expected_status noindex, nofollow)" >&2
    failed=1
    return
  fi

  echo "OK $url: $result"
}

cdn=https://cdn.taskly.iy0306.com
auth=https://auth.taskly.iy0306.com
guidance=https://nnct-corp-guidance-2026.taskly.iy0306.com

probe "$cdn/docs/api/index.html" 200
probe "$cdn/docs/api/openapi.yaml" 200
probe "$cdn/assets/logo.jpg" 200
probe "$cdn/docs/mcp/clients/install.sh" 200
probe "$cdn/task-image-cdn/" 404

probe "$auth/" 200
probe "$auth/login" 200
probe "$auth/mfa" 200
probe "$auth/theme-init.js" 200
probe "$auth/theme-init.css" 200
probe "$auth/noindex-audit-nonexistent/" 404

probe "$guidance/" 200
probe "$guidance/search/" 200
probe "$guidance/index.txt" 200
probe "$guidance/search/index.txt" 200
probe "$guidance/ogp.jpg" 200
probe "$guidance/offline-worker.js" 200
probe "$guidance/noindex-audit-nonexistent/" 404

exit "$failed"
