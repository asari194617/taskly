# Dagu 移行

Dagu は JST で起動します。定期処理は Go バッチを実行し、成功・失敗を既存の Discord webhook に通知します。管理画面は SSH 転送でアクセスし、実行履歴、ログ、手動実行、再試行に使います。Datadog では実行結果、スケジューラのハートビート、バックアップの鮮度、API の状態を監視できます。

| ワークフロー | JST | 処理 |
| --- | --- | --- |
| `account_erasure` | 02:30 | 保留・同意イベントの保持期限を考慮した消去と認証サービス・R2 の消去 |
| `backup_mysql` | 03:00、11:00、19:00 | アプリ DB の暗号化、FTPS 保存、読み戻し検証 |
| `day_shift_index_increment` | 03:00 | 休日・学校カレンダーを考慮した担当順の更新 |
| `notifications` | 07:00、17:00 | 課題の Email、Web Push、Discord 配信 |
| `day_shift_notify_0830` | 08:30 | 日直の Email と Web Push |
| `moderation_daily` | 11:15 | モデレーション処理 |
| `backup_freshness` | 5 分ごと | バックアップの鮮度とスケジューラのハートビートを Datadog に送信 |

## QA

既存 Taskly 環境の `infra/` から Compose を実行する場合、既存のサービスと同じプロジェクト名を使います。Dagu 側の実ジョブは `TASKLY_DAGU_JOBS_ENABLED=1` のときに起動します。初回の起動検証には既定値の `0` を使います。

```sh
export COMPOSE_FILE=docker-compose.yml:docker-compose.dagu.yml
docker compose up -d --build --no-deps --wait dagu
docker compose exec -T dagu dagu validate /etc/dagu/dags/*.yaml
docker compose exec -T dagu dagu start /etc/dagu/dags/taskly_smoke.yaml
```

管理画面の待受はホストの `127.0.0.1:3074` です。SSH でこのポートを転送し、初回のセットアップ画面で管理アカウントを作ります。QA で実ジョブを試す際は、使い捨て DB、テスト用 Discord webhook、SMTP、R2、FTPS を設定してから有効にします。

## Datadog

本番では `docker-compose.dagu.prod.yml` を重ねると、既存 Datadog Agent の DogStatsD ソケットに送信します。`infra/dagu/datadog/` にある OpenMetrics と HTTP Check の設定をホスト Agent に追加すると、API メトリクスとループバックのヘルスを直接収集できます。ダッシュボード定義は同ディレクトリの `dashboard.json` です。

切り替え前に、既存の障害通知と同じ Discord 宛先で Datadog モニターの通知と復旧を確認します。少なくとも次の信号を確認します。

- `taskly.dagu.runs` の `outcome:failure` と、各ワークフローの成功が予定間隔を超えて確認できない場合
- `taskly.dagu.scheduler.heartbeat` の欠損と、API・MCP・Dagu の HTTP Check 異常
- `taskly.backup.last_verified_timestamp` の 0 または欠損と、`taskly.backup.verified_age_seconds` の 14 時間・24 時間超過
- API の 5xx 率とレイテンシ、失敗・滞留した連携ジョブ、通知失敗

## 本番切り替え時の確認

本番リリースは Dagu の Compose 設定を重ねます。初回は Dagu からバックアップと Discord の配信状態を確認し、Airflow の実行中・待機中ジョブがない場合にスケジューラを切り替えます。Dagu 起動に失敗した場合は旧コンテナを再起動します。切り替え時は、予定枠の前後にかからないようにします。

両スケジューラは同じ `airflow-backups` ボリュームを参照します。アプリ DB の `.last-verified` と Discord 配信の `discord-delivery/` を Dagu ユーザー（UID 50000）が読み書きできる状態にします。独自の配信状態ディレクトリを使っている場合は、切り替え前に既存データを配置します。

Dagu で FTPS の読み戻し検証と Discord 通知を確認し、Datadog に本番メトリクスが到達したら、旧 Airflow / Prometheus 系コンテナを停止・削除します。Airflow のメタ DB、バックアップと Discord 配信状態のボリュームはそのまま保持します。

保留の解除と期限超過件数の監査は [アカウントデータ運用](account-data.md) を参照してください。Dagu の履歴と管理アカウント情報は `dagu-data` にあり、アプリ DB の暗号化バックアップとは別の永続ストレージです。

## 通知の再試行

既存の Dagu 実行を再試行すると元の予定時刻が使われます。Airflow 側で開始した配信を Dagu で引き継ぐ場合は予定時刻を明示します。例では 2026 年 12 月 28 日の朝枠を指定します。

```sh
docker compose exec -T dagu dagu start --scheduled-at 2026-12-28T07:00:00+09:00 /etc/dagu/dags/notifications.yaml
```

Discord で送信結果が不明になった通は、[Discord 配信の復旧手順](../batches/notifications/README.md#discord-の分割と再実行)と同じ `resolve` コマンドを、`docker compose exec -T dagu notifications-delivery-channels-discord resolve ...` で実行します。
