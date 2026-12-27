# 通知バッチの配信対象

現行の `notifications` DAG、Queue Manager、配信プログラムの動作をまとめます。

## 実行順序と時刻

`infra/airflow/dags/notifications.py` は毎日 07:00 と 17:00 JST に実行します
（cron は UTC の `0 22,8 * * *`）。Queue Manager の後に email、webpush、discord
の配信ジョブが並列に動きます。実行ファイルは Airflow イメージ内の
`/opt/airflow/bin/` にあります。

## 課題通知

- Queue Manager・メール・Discord は JST の日付で同じ課題を抽出します。朝（07:00）は今日と明日、
  夕方（17:00）は今日の `deadline_until` が `AFTER_SCHOOL`（放課後まで）の課題と、
  明日・明後日の課題が対象です。`deadline_until=NONE`（時間指定なし）の課題は朝夕とも対象外です。
  前日以前と3日後以降も対象外です。
- Queue Manager は対象課題について、対象ユーザーごとに `channel='webpush'` の行を
  `notifications_queue` に追加します。`TASK` と実行時間帯の
  `TASK_MORNING` / `TASK_EVENING` 設定、Web Push の有効状態を参照します。
- Web Push 配信は未処理のキューを最大 200 件読みます。削除済み・ブロック中のユーザー、
  無効な通知設定、購読がないユーザーを除外し、有効な購読へ送信します。VAPID 鍵は
  DB の値を優先し、環境変数を代替として使います。
- メール配信はキューを読みません。実行時に締切が近い課題と対象ユーザーを取得し、
  Email と `TASK`・実行時間帯の設定を確認してユーザーごとにダイジェストを組み立てます。
  `users.notification_lang` に従って email-compose の gRPC で本文を生成し、SMTP で送信します。
- メール配信も上記の朝夕の対象範囲で通知します。SQL の境界値は JST の日付文字列で渡し、
  DB 接続のタイムゾーンによる前日へのずれを防ぎます。
- メールと Web Push では、令和9年度以降の選択科目を同年度の履修プランに入力した科目に絞ります。
  一般科目は入力済みの希望順位をすべて含めます。履修プランが未入力の場合は全科目が対象です。
  Web Push はキュー投入時と送信前に履修プランを確認します。
- Queue Manager・メール・Discord は `delivery-channels/common` の `FetchDueTasks` と
  `LoadEligibleUsersAndPrefs` を使います。Web Push はキュー内の単一ユーザーに対して
  同じ判定を行う `LoadEligibleUserAndPrefs` を使います。課題は期限の昇順で取得します。
  ブロック・削除済み判定と端末・通知種別設定の読込はこの module に集約しています。
- 既定値は呼び出し側で指定します。Queue Manager は Email 有効・Web Push 無効、
  `TASK` と朝夕の種別を有効とします。メールは Email/Web Push とも有効、
  通知種別に既定値を置かず、設定がない `TASK`・朝夕は許可します。Discord は
  Email 有効・Web Push 無効、`TASK`/`DAYSHIFT` 有効です。Web Push 配信は
  Web Push 無効を既定値とし、有効な端末設定がある場合だけ送信します。
- Queue Manager は日直候補も作りますが、宛先ユーザーが `0` のままなので現在は
  キューに投入されず、この DAG から日直通知は配信されません。日直向けには別の
  `day_shift_notify_0830` DAG があります。

## Discord の分割と再実行

課題を締切の昇順、同じ締切では課題 ID の昇順に並べ、1通につき embed 10個、合計6,000文字以内に分割します。長いタイトルと教科名は省略記号を付けて短くし、期日ラベルを残します。課題0件では送信しません。各通に `[Taskly YYYY-MM-DD-am 1/3]` のように JST の日付・朝夕（`am` / `pm`）・通番を表示します。

Airflow の予定時刻に対応する日付・朝夕を再実行でも使います。予定実行を手動で復旧するときは、元の DAG run の失敗した `discord_delivery` だけをクリアしてください。CLI から直接送る場合は `DISCORD_SCHEDULED_AT` に元の予定時刻を RFC3339 形式で指定します。

送信内容と進捗は scheduler の永続 volume にある `/opt/airflow/backups/discord-delivery` に保存します。`DISCORD_DELIVERY_STATE_DIR` で変更する場合も永続 volume 内の専用ディレクトリを指定してください。Webhook の `wait=true` 応答でメッセージ ID を確認した通は再送しません。429 では Discord の指定時間を尊重して再試行します。通信タイムアウト、5xx、確認 ID がない応答、送信途中のプロセス停止では自動再送を止め、対象の通を結果不明として記録します。

### 結果不明の照合

1. Airflow の失敗ログから日付・朝夕・通番を確認し、運用担当者が Discord の配信先で同じ表示のメッセージを調べます。
2. メッセージが見つかったら、以下の1行目で実際のメッセージ ID を記録します。配信先を確認して未着と判断できた場合は、2行目でその通を再送可能にします。結果を確認できるまで状態ファイルを保持します。

   ```sh
   docker compose exec -T airflow-scheduler /opt/airflow/bin/notifications-delivery-channels-discord resolve 2026-12-27-am 2 sent MESSAGE_ID
   docker compose exec -T airflow-scheduler /opt/airflow/bin/notifications-delivery-channels-discord resolve 2026-12-27-am 2 retry
   ```

3. 元の `discord_delivery` をクリアし、未確認だった通と後続の通を確認します。SMTP と Web Push の成功済みタスクのクリアは不要です。

状態ファイルには未確認分の課題タイトル等が一時的に残ります。確認後は Discord メッセージ ID だけを保持します。永続 volume を失った期間の再実行は、対象の朝夕を配信先と照合して判断してください。

## 実装

- DAG: `infra/airflow/dags/notifications.py`
- キュー投入: `batches/notifications/que-manager/main.go`
- メール: `batches/notifications/delivery-channels/email/`
- Web Push: `batches/notifications/delivery-channels/web-push/main.go`
- Discord: `batches/notifications/delivery-channels/discord/app.go`

通知設定 API とデータモデルは [`../../notifications.md`](../../notifications.md) を参照してください。
