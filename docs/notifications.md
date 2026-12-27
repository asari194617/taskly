# 通知設定・配信

通知機構は「通知種類（types）」と「デバイス（devices）」に分離されています。通知種類の設定は方法（メール/プッシュ）に共通です。

## 通知方法（Methods）

- Web Push: 現在のブラウザのスイッチで有効/無効を切り替えます。ブラウザ購読の登録/解除を行い、端末（device）行をミラーします。別端末の設定は通知端末の設定から変更できます。
- Email: ユーザー単位の有効/無効。メールは配信時にオンザフライで合成（キュー投入なし）。

## 通知の種類（Types：方法に共通）

- 期限が近い課題（`TASK`）: ON/OFF。
- 朝の通知（`TASK_MORNING`）: ON/OFF（朝バッチ枠で適用）。
- 夕方の通知（`TASK_EVENING`）: ON/OFF（夕方バッチ枠で適用）。
- 日直のお知らせ（`DAYSHIFT`）: ON/OFF。

備考:

- `TASK_MORNING`/`TASK_EVENING` は時間帯ゲート。未設定時は既定 ON。
- 種類は方法に依存せず共通フラグです（メール/プッシュに同様に適用）。

## データモデル

- `notification_type_prefs`: `id`, `user_id`, `notification_type`, `is_enabled`, `created_at`, `updated_at`
- `notification_devices`: `id`, `user_id`, `platform`（`EMAIL`/`WEBPUSH` など）, `name`, `payload`, `is_enabled`, `created_at`, `updated_at`
- `web_push_subscriptions`: ブラウザーの Push 購読。購読解除時に該当行を削除し、対応する通知端末を無効にします。
- `notifications_queue`: Web Push 配信用のキュー。`event_key` で同じ対象・日付・時間帯の再投入を防ぐ。
- `notification_deliveries`: 宛先単位の配信結果。`sending`、`sent`、`error` と試行回数・エラーを保持する。

## サーバー API（REST）

- Methods:
  - `GET /settings/notification-methods` → `{ email, webpush }`
  - `POST /settings/notification-methods` body `{ email?: bool, webpush?: bool }`
- Types:
  - `GET /settings/notification-types` → `{ TASK, TASK_MORNING, TASK_EVENING, DAYSHIFT }`
  - `POST /settings/notification-types` body `{ key: string, value: bool }`
- 端末（Web Push）:
  - `GET /push/devices` → `[ { id, name, is_enabled } ]`
  - `POST /push/devices/:id` body `{ is_enabled: bool }`
- Web Push 購読:
  - `POST /push/subscribe`（購読登録＋デバイス enabled）
  - `POST /push/unsubscribe`（購読解除＋デバイス disabled）
  - `POST /push/status` body `{ endpoint: string }` → `{ enabled: bool, registered: bool }`（購読の登録状態と端末の有効状態）
  - `POST /push/test` body `{ endpoint: string }` → `{ sent: number }`（指定した購読に対して Push サービスが受け付けた件数）
- 旧互換:
  - `GET/POST /settings/push`（内部的に Web Push デバイス enabled にマップ）

## フロントエンド

- `apps/web/src/react/settings/Notifications.tsx`: 通知方法、通知種類、端末設定を表示します。
- `apps/web/src/react/admin/NotificationSettings.tsx`: 管理者が指定ユーザーの配信方法と通知の種類を確認・変更します。Web Push は端末ごとに操作でき、メールや通知の種類を変更しても端末の有効状態は変わりません。変更は操作ごとに保存し、登録データの手動管理は詳細操作から行います。Web Push の利用には本人のブラウザーで購読登録が必要です。
- 端末名は User-Agent から推定。

サンプル:

```graphql
query GetUserNotifs($id: Int!) {
  adminUserNotificationTypePrefs(user_id: $id) {
    TASK
    TASK_MORNING
    TASK_EVENING
    DAYSHIFT
  }
  adminUserDevices(user_id: $id) {
    id
    platform
    is_enabled
    updated_at
  }
}
```

```graphql
mutation UpdatePrefs($id: Int!) {
  adminUserSetNotificationTypePref(
    user_id: $id
    notification_type: "TASK"
    enabled: true
  )
  adminUserSetNotificationSettings(
    user_id: $id
    email_enabled: true
    webpush_enabled: false
  )
}
```

## バッチ（Queue/Delivery）

課題の対象範囲は JST 基準で共通です。朝（07:00）は今日・明日、夕方（17:00）は
今日の放課後まで（`deadline_until=AFTER_SCHOOL`）の課題と、明日・明後日の課題です。
`deadline_until=NONE`（時間指定なし）の課題は朝夕とも通知しません。
Queue Manager、Email、Discord に同じ期限の範囲を適用します。メールと Web Push はさらに令和9年度以降の選択科目を、本人の同年度履修プランで希望した科目に絞ります。未入力の年度は全科目を対象とし、Web Push はキュー投入時と送信前に確認します。

- キュー管理（`batches/notifications/que-manager`）:
  - 対象課題を Web Push キューに投入。`TASK` と時間帯に応じた `TASK_MORNING`/`TASK_EVENING` を適用。
  - 日直は 08:30 の日直 DAG が担当者を確定してキューに投入する。
  - Email はキュー投入せず、配信時に対象課題とユーザーを取得する。
- Web Push 配信（`batches/notifications/delivery-channels/web-push`）:
  - `channel='webpush'` を購読ごとに配信する。成功済み購読は再実行時に再送しない。Airflow の `notifications` DAG と日直 DAG から実行される。
- メール配信（`batches/notifications/delivery-channels/email`）:
  - `notifications` DAG から実行され、ユーザーごとの課題ダイジェストを email-compose の gRPC と SMTP で送信する。`TASK` と実行時刻に応じた `TASK_MORNING`/`TASK_EVENING` を適用する。
- Discord 配信（`batches/notifications/delivery-channels/discord`）:
  - `notifications` DAG が課題を分割し、JST の日付・朝夕・通番付きで送信する。同じ時間帯の再実行は、成功確認済みの送信を飛ばして再開する。

対象ユーザーと実行順序は [`batches/notifications/README.md`](batches/notifications/README.md) を参照してください。

## 既定値

- デバイス: `Email=true`, `WebPush=false`。
- 種類: `TASK`, `TASK_MORNING`, `TASK_EVENING`, `DAYSHIFT` は既定 ON。
- 配信メールの言語: `users.notification_lang` の既定値 `ja`。基本設定から日本語・英語を選択でき、ログインコード、課題ダイジェスト、日直、モデレーション通知に反映されます。

## 運用

- メールが意図しない言語で届いた場合は、下記「メール言語の切り分け」で対象ユーザーの通知言語と全体の分布を確認する。
- 旧アカウント単位の Web Push 設定（`payload IS NULL`）は API 起動時に既存購読へ展開します。端末ごとに保存された設定を優先し、旧設定が存在しない購読は自動的に有効にしません。
- Push サービスが HTTP 404/410 を返した購読は削除し、対応端末を無効にします。テスト通知は現在のブラウザを対象にし、サービスが受け付けたときにだけ成功を表示します。
- 再試行可能な配信失敗は Airflow タスクを失敗にし、`notification_deliveries.status='error'` と Web Push では `notifications_queue.status='error'` に記録する。Web Push の失敗行は `processed_at` を空のまま保ち、次の実行で失敗した購読だけを再試行する。両 DAG は 5 分間隔で最大 2 回再試行する。
- `sending` が残った場合は、SMTP や Push サービスが受け付けた直後にプロセスが停止した可能性がある。自動再送はせず、送信先で受信状況を確認してから `sent` または `error` に更新する。SMTP には受信側の冪等 API がないため、この状態の自動的な厳密一回配信は保証できない。

### メール言語の切り分け

課題ダイジェストは配信時に `users.notification_lang` を読み、`en` の場合だけ英語、それ以外は日本語で件名・本文を生成する。ブラウザーの表示言語とは別の設定なので、画面が日本語でもメールが英語になることがある。

1. メールの種類・件名を確認する。課題ダイジェストの件名は日本語では `[Taskly]期限が近い課題`、英語では `[Taskly] Upcoming tasks`。
2. アプリ DB で対象ユーザーの設定と、削除されていないユーザー全体の分布を読み取り専用で確認する。以下の `?` は調査対象のメールアドレスをバインドするプレースホルダー。

   ```sql
   SELECT id, notification_lang, is_deleted
   FROM users WHERE email = ?;

   SELECT notification_lang, COUNT(*) AS active_users
   FROM users WHERE is_deleted = 0 GROUP BY notification_lang;
   ```

3. 認証を分離した環境では認証 DB の同じユーザーも照合する。両 DB の値が違う場合は[プロフィール同期](auth-user-projection-sync.md)を調査する。
4. 利用者が日本語の通知を希望する場合は「設定 → 基本設定 → 配信メールの言語」で日本語を選び、保存する。認証 DB とアプリ DB の片方だけを直接更新しない。

現在の設定だけでは、過去の配信時点の設定や、誰がいつ変更したかは断定できない。調査対象のメールアドレスやメール本文はリポジトリに記録しない。

## 対象者・設定の判定表

| 配信 | 対象者 | 必要な設定 | ブロック・削除 | 再実行 |
| --- | --- | --- | --- | --- |
| 課題 Email | 期限内の課題があるユーザー | Email、`TASK`、朝は `TASK_MORNING` / 夕方は `TASK_EVENING` | 除外 | 同日・同時間帯は送信済みユーザーを除外 |
| 課題 Web Push | 同上 | Web Push デバイス、購読、`TASK`、朝夕の該当設定 | 除外 | 課題・ユーザー・時間帯ごとに重複投入を防ぎ、購読ごとに送信済みを除外 |
| 日直 Email | 当日の担当グループ | Email、`DAYSHIFT` | 除外 | 同日・ユーザーごとに送信済みを除外 |
| 日直 Web Push | 当日の担当グループ | Web Push デバイス、購読、`DAYSHIFT` | 除外 | 同日・ユーザーごとに重複投入を防ぎ、購読ごとに送信済みを除外 |

未設定時は Email と通知種類が ON、Web Push が OFF。朝夕の設定は課題のみに適用し、日直には適用しない。配信直前にもユーザー・ブロック・種類・Web Push デバイスを再確認する。Web Push は購読の endpoint に対応する有効な端末にだけ送る。

## 既知の注意点

- `payload` は JSON を推奨（将来の拡張用）。
- Mobile（`IOS`/`ANDROID`）は将来拡張枠。
