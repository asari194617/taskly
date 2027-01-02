#!/usr/bin/env bash
set -euo pipefail

image=${1:?Dagu image required}
fixture=$(mktemp -d)
server=''
cleanup() {
  if [[ -n "$server" ]]; then docker rm -f "$server" >/dev/null; fi
  rm -rf "$fixture"
}
trap cleanup EXIT
chmod 755 "$fixture"

cat >"$fixture/notifications-que-manager" <<'STUB'
#!/bin/sh
set -eu
test "$TASKLY_SCHEDULED_AT" = "2026-12-27T22:00:00Z"
STUB
cp "$fixture/notifications-que-manager" "$fixture/notifications-delivery-channels-email"
cp "$fixture/notifications-que-manager" "$fixture/notifications-delivery-channels-web-push"
cat >"$fixture/notifications-delivery-channels-discord" <<'STUB'
#!/bin/sh
set -eu
test "$DISCORD_SCHEDULED_AT" = "2026-12-27T22:00:00Z"
STUB
chmod 755 "$fixture"/notifications-*

docker run --rm --platform linux/amd64 --network none --entrypoint sh "$image" -ec '
  dagu validate /etc/dagu/dags/*.yaml
  mysqldump --version | grep -q "MySQL Community Server"
  proto=/workspace/apps/email-compose/src/proto/email.proto
  test -r "$proto" && test -s "$proto" || { echo "Missing email composer proto: $proto" >&2; exit 1; }
  dagu start /etc/dagu/dags/taskly_smoke.yaml
  dagu status taskly_smoke | grep -i "Result: Succeeded"
'
docker run --rm --platform linux/amd64 --network none --entrypoint sh \
  --mount "type=bind,source=$fixture,target=/fixtures,readonly" "$image" -ec '
  export PATH="/fixtures:$PATH" TASKLY_DAGU_JOBS_ENABLED=1
  dagu start --scheduled-at "2026-12-28T07:00:00+09:00" /etc/dagu/dags/notifications.yaml
  dagu status notifications | grep -i "Result: Succeeded"
'

server=$(docker run -d --platform linux/amd64 --network none "$image")
for _ in {1..15}; do
  if docker exec "$server" taskly-jobs health http://127.0.0.1:8080/api/v1/health; then
    exit 0
  fi
  sleep 1
done
docker logs "$server" >&2
exit 1
