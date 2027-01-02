# syntax=docker/dockerfile:1.7
FROM --platform=$BUILDPLATFORM golang:1.27.5-bookworm AS batch-builder

ARG TARGETOS
ARG TARGETARCH

WORKDIR /src
COPY batches/go.mod batches/go.sum ./batches/
COPY batches/notifications/delivery-channels/common/go.mod batches/notifications/delivery-channels/common/go.sum ./batches/notifications/delivery-channels/common/
WORKDIR /src/batches
RUN --mount=type=cache,target=/go/pkg/mod,sharing=locked \
    go mod download
COPY batches/ ./
RUN --mount=type=cache,target=/go/pkg/mod,sharing=locked \
    --mount=type=cache,target=/root/.cache/go-build,sharing=locked \
    set -eux; \
    mkdir -p /out/bin; \
    export CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH"; \
    go build -trimpath -o /out/bin/backup-mysql ./backup-mysql; \
    go build -trimpath -o /out/bin/moderation ./moderation; \
    go build -trimpath -o /out/bin/day-shift-rotations ./day-shift-rotations; \
    go build -trimpath -o /out/bin/taskly-jobs ./taskly-jobs; \
    go build -trimpath -o /out/bin/notifications-que-manager ./notifications/que-manager; \
    (cd notifications/delivery-channels/email && go build -trimpath -o /out/bin/notifications-delivery-channels-email .); \
    (cd notifications/delivery-channels/discord && go build -trimpath -o /out/bin/notifications-delivery-channels-discord .); \
    (cd notifications/delivery-channels/web-push && go build -trimpath -o /out/bin/notifications-delivery-channels-web-push .)

FROM ghcr.io/dagucloud/dagu:2.32.1@sha256:b62d721459968ffdfbbaad1d07bad9fcf9cd3d2c9955c57858723ee3cf71a60c AS dagu
FROM mysql:8.4 AS mysql-client

FROM debian:bookworm-slim
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates libstdc++6 libssl3 zlib1g tzdata && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd -g 50000 taskly && useradd -u 50000 -g taskly -d /var/lib/dagu taskly && \
    install -d -o taskly -g taskly -m 0700 /var/lib/dagu /var/lib/taskly/backups
COPY --from=dagu /usr/local/bin/dagu /usr/local/bin/dagu
COPY --from=dagu /usr/share/doc/dagu/ /usr/share/doc/dagu/
COPY --from=mysql-client /usr/bin/mysqldump /usr/local/bin/mysqldump
COPY --from=batch-builder /out/bin/ /usr/local/bin/
COPY apps/email-compose/src/proto/email.proto /workspace/apps/email-compose/src/proto/email.proto
COPY infra/dagu/dags/ /etc/dagu/dags/
ENV DAGU_HOME=/var/lib/dagu DAGU_DAGS_DIR=/etc/dagu/dags DAGU_WIKI_DIR=/var/lib/dagu/wiki \
    DAGU_HOST=0.0.0.0 DAGU_PORT=8080 DAGU_TZ=Asia/Tokyo \
    DAGU_COORDINATOR_ENABLED=false DAGU_AUTH_MODE=builtin TZ=Asia/Tokyo
# Dagu filters process variables from steps. Only pass settings used by Taskly jobs.
ENV DAGU_ENV_PASSTHROUGH="TASKLY_DAGU_JOBS_ENABLED,NODE_ENV,APP_NAME,WEB_URL,DB_HOST,DB_PORT,DB_NAME,DB_USER,DB_PASSWORD,MYSQL_HOST,MYSQL_PORT,MYSQL_DATABASE,MYSQL_USER,MYSQL_PASSWORD,AUTH_ACCOUNT_LIFECYCLE_EXTERNAL,AUTH_LIFECYCLE_SYNC_URL,AUTH_INTERNAL_TOKEN,R2_ENDPOINT,R2_BUCKET,R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY,JAPAN_HOLIDAYS_ICS_URL,SCHOOL_CAL_URL,EMAIL_COMPOSE_GRPC_ADDR,EMAIL_COMPOSE_GRPC_TIMEOUT,EMAIL_COMPOSE_GRPC_MAX_ATTEMPTS,EMAIL_COMPOSE_GRPC_RETRY_DELAY,EMAIL_COMPOSE_HTTP_ADDR,SMTP_HOST,SMTP_PORT,SMTP_FROM,SMTP_USER,SMTP_PASSWORD,SMTP_TLS,SMTP_TIMEOUT,SMTP_USE_AUTH,VAPID_PUBLIC_KEY,VAPID_PRIVATE_KEY,VAPID_SUBJECT,DISCORD_WEBHOOK_URL,DISCORD_WEBHOOK_TOKEN,DISCORD_DELIVERY_STATE_DIR,DISCORD_EMBED_COLOR_SUCCESS,DISCORD_EMBED_COLOR_FAILURE,BACKUP_DIR,BACKUP_AGE_RECIPIENT,BACKUP_RETENTION_DAYS,BACKUP_MIN_COPIES,FTP_HOST,FTP_PORT,FTP_USER,FTP_PASSWORD,FTP_DIR,GEMINI_API_KEY,GEMINI_MODEL,DD_DOGSTATSD_URL,DD_ENV,TIMEZONE"
USER 50000:50000
ENTRYPOINT ["dagu"]
CMD ["start-all"]
