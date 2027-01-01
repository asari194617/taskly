# バッチ処理

各種バッチ処理を実行するためのディレクトリです。

## ディレクトリ構成

- `batches/notifications/que-manager`: 課題の Web Push キューを管理するバッチ
  - `batches/notifications/delivery-channels/email`: メールで通知を送信するバッチ
  - `batches/notifications/delivery-channels/web-push`: Web Pushに通知を送信するバッチ
  - `batches/notifications/delivery-channels/discord`: Discordに通知を送信するバッチ
- `batches/day-shift-rotations`: 日直のローテーションを生成するバッチ
- `batches/backup-mysql`: MySQLのバックアップを行うバッチ
- `batches/moderation`: モデレーション通知を処理するバッチ

通知バッチの現行動作は [`../docs/batches/notifications/README.md`](../docs/batches/notifications/README.md) を参照してください。

## 本番での実行管理

本番では Dagu が Go バッチを実行します。スケジュールと管理画面の接続手順は [Dagu の運用手順](../docs/operations/dagu-migration.md)を参照してください。MySQL の暗号化バックアップは 03:00、11:00、19:00 JST に実行します。

## 旧 Airflow 構成

以下は開発・移行用の Airflow 構成です。

- 各処理はApache Airflowで管理します。
- Airflowの設定は`infra/airflow`にあります。
- AirflowのWeb UIは`http://localhost:3065`でアクセスできます。
- 処理の結果はDiscordのWebhookに通知されます。
- WebhookのURLは`.env`の`DISCORD_WEBHOOK_URL`で設定されています。
- Go バッチと Python の DAG / worker を Airflow から実行します。Go コードを変更した場合は Airflow イメージを再ビルドします。

### Airflow の DAG

スケジュールの正本は `infra/airflow/dags/` です。以下は UTC cron を JST に換算した通常の実行時刻です。

| DAG | JST | 処理 |
| --- | --- | --- |
| `account_erasure` | 毎日 02:30 | 保持期限後の退会データ消去。認証サービスとの同期を含む |
| `backup_mysql` | 毎日 03:00 | アプリDB、続いて Airflow メタDBの暗号化バックアップ |
| `day_shift_index_increment` | 毎日 03:00 | 休日・学校カレンダーを考慮した日直インデックス更新 |
| `notifications` | 毎日 07:00 / 17:00 | キュー生成と Email / Web Push / Discord 配信 |
| `day_shift_notify_0830` | 毎日 08:30 | 当日の日直通知 |
| `moderation_daily` | 毎日 11:15 | モデレーション通知 |

`account_erasure`、日直インデックス更新、日直通知などには Python 実装もあります。
Go のバッチ実行ファイルは Airflow イメージ内の `/opt/airflow/bin` に配置します。
ローカルの初期化は [開発手順](../docs/local-development.md#optional-airflow)、
Python の検証は [Airflow テスト](../docs/operations/airflow-python-tests.md)を参照してください。

## 各バッチの説明

### `batches/notifications/que-manager`

課題の Web Push 通知キューを管理するバッチです。

- 期限が近い課題を抽出し、対象ユーザーの Web Push キューへ投入します。
- 期限が近い課題の通知は、毎日7:00, 17:00に実行されます。
- 現行の抽出範囲は、JST の当日 00:00 以上、3日後 00:00 未満（2日後の終日まで）です。
- 表記は
  - 今日
  - あす
  - あさって
  - XX日 (月を跨がない場合)
  - XX月YY日 (月を跨ぐ場合)
  - YYYY年XX月YY日 (年を跨ぐ場合)
    のいずれかになります。
- Queue Manager の日直候補は宛先未確定のため、この DAG からは配信されません。日直通知は別の `day_shift_notify_0830` DAG で処理します。
- ブロック対象のユーザーには通知しません。
- 通知の内容は、課題のタイトルと期限です。

### `batches/notifications/delivery-channels/email`

メールで通知を送信するバッチです。

- 実行時に対象課題を取得し、ユーザーごとのダイジェストを生成してメールで送信します。

### `batches/notifications/delivery-channels/web-push`

Web Pushに通知を送信するバッチです。

- `que-manager`からキューイングされた通知を取得し、Web Pushで送信します。

### `batches/day-shift-rotations`

(使わない)

### `batches/backup-mysql`

MySQLのバックアップを圧縮して age で暗号化し、明示的 FTPS でアップロードします。設定と復元手順は [バックアップ運用手順](../docs/operations/mysql-backup.md) を参照してください。

#### 処理

1. `mysqldump` の出力をストリーミングで gzip 圧縮、age 暗号化
2. XServer Static に FTPS で一時名にアップロードし、再取得して SHA-256 を照合
3. 照合成功後に正式名へ変更し、14日を超える古いファイルを削除（最低3世代は保持）
4. スケジューラの実行結果を Discord に通知

接続情報は `.env` の `BACKUP_AGE_RECIPIENT` と以下の変数で設定します。

- `FTP_HOST`
- `FTP_PORT`
- `FTP_USER`
- `FTP_PASSWORD`
- `FTP_DIR` (オプション、デフォルトは`/backups`)

- 旧 Airflow 構成では毎日03:00に取得し、失敗時は10分間隔で2回再試行します。
- ローカルファイルの権限は600です。
- ファイル名は UTC の `backup-YYYYMMDD-HHMMSS.sql.gz.age` です。
