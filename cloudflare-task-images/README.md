# 課題画像最適化 Worker

Cloudflare R2のアップロード通知をQueuesで受信し、Images Bindingで画像を軽量化するWorker。課題画像の認証付きCDN配信も担当する。[課題画像の仕様](../docs/features/task-images.md)、[ローカル開発](../docs/local-development.md#cloudflare-local-development)を参照。

## 本番リソースと初期設定

対象は既存の非公開バケット `taskly-task-images`。以下をCloudflareダッシュボードまたはロックファイルに固定されたCLIで設定する。

1. `taskly-image-optimization` と `taskly-image-optimization-dlq` の2つのQueueを作成する（既に存在する場合は再作成不要）。
2. `taskly-task-images` のCORS設定に `If-None-Match` ヘッダーを追加する。既存の許可origin、GET・PUTと他のヘッダーは維持する。
3. バケットのライフサイクル設定に `task-image-uploads/` と `task-image-failures/` の2つのprefixそれぞれについて1日後にオブジェクトを削除するルールを追加する。既存のルールを維持し、最終画像の `task-images/` は対象外とする。
4. WorkerにAPIと共有する32バイト以上のランダムな署名用Secret（16進数64文字）を設定し、デプロイする。`cdn.taskly.iy0306.com/task-image-cdn/*` のルートだけを追加する。
5. R2のイベント通知に `PutObject`、prefix `task-image-uploads/`、宛先Queue `taskly-image-optimization` のルールを追加する。
6. 署名付きCDNルートは不正な署名で404を返すこと、検証用画像が最終キーに変換されることを確認してからAPIを有効化する。

```sh
cd cloudflare-task-images
npm ci
npx cf queues create --queue-name taskly-image-optimization
npx cf queues create --queue-name taskly-image-optimization-dlq
npx cf queues list
# 安全に管理するJSONまたはdotenvファイルに TASK_IMAGE_CDN_SECRET を設定し、
# Gitに含めずに指定する。
npx cf deploy --mode production --secrets-file /path/to/worker-secrets.json
# 上の queues list で確認したIDを指定する。
npx cf r2 buckets event-notifications update '<queue-id>' \
  --bucket-name taskly-task-images \
  --rules '[{"actions":["PutObject"],"prefix":"task-image-uploads/"}]'
```

デプロイ前の確認には `npm run build` と `npm test` を利用できる。

[イベント通知](https://developers.cloudflare.com/r2/buckets/event-notifications/)・[Images Binding](https://developers.cloudflare.com/images/optimization/binding/)・[R2ライフサイクル](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)・[CORS](https://developers.cloudflare.com/r2/buckets/cors/)

## APIの有効化と切り戻し

GitHub `production` environmentに `TASK_IMAGE_OPTIMIZATION_ENABLED=1`、`TASK_IMAGE_CDN_URL=https://cdn.taskly.iy0306.com/task-image-cdn` のVariablesと、Workerと同じ値の `TASK_IMAGE_CDN_SECRET` Secretを設定する。既存の `PROD_ENV` とR2専用Secretsはそのまま利用する。これらの設定は本番デプロイ時に専用の環境変数に組み込まれる。WebとAPIの新しいバージョンが配信されてから最適化を有効化する。DBの変更は不要。上限値を変更する場合はAPIの `TASK_IMAGE_MAX_BYTES` と `cloudflare.config.ts` の同名Bindingを同じ値にする（Images Bindingの入力は20 MBまで）。

Queueの処理に失敗した場合は個別に再試行し、3回の再試行後にDLQへ移動する。DLQを監視し、失敗の原因を解消した上で必要な通知を再投入する。一時画像と失敗マーカーは1日後に期限切れとなる。

切り戻す場合は `TASK_IMAGE_OPTIMIZATION_ENABLED=0` にしてAPIを再デプロイする。既存の最終画像キーは変わらないので、最適化済み画像も従来の署名付きR2 GET URLで表示可能。処理中の通知はQueueで消化させる。CDNも切り戻す場合は両方のCDN設定を削除してAPIを再デプロイする。

## 既存画像の一括最適化

すでに `task-images/` に保存されている画像も、現在の画像IDを維持したまま同じImages Bindingで変換できる。実行前に、このバッチ処理に対応するWorkerをデプロイしておく。

```sh
cd cloudflare-task-images
# 本番アカウントを明示する。対象件数・容量・未最適化件数のみを表示する。
CLOUDFLARE_ACCOUNT_ID=<account-id> npm run backfill
# 内容を確認した後、既存画像用のメッセージを画像最適化Queueへ登録する。
CLOUDFLARE_ACCOUNT_ID=<account-id> npm run backfill -- --apply
```

バッチは `task-images/<user-id>/<uuid>` を全ページ列挙し、最適化済みの画像を除いた対象のキー・ETag・実サイズをQueueへ送る。Workerは所有者と画像の実形式を検証してから変換し、厳密に小さくなる場合のみ現在のETagに対する条件付きPUTで同じキーへ保存する。より新しい版や削除済みの画像を上書き・再作成しない。最終画像のメタデータと所有者情報を維持し、CDNのキャッシュキーは新しいETagに変わる。

既存データを置き換える前に `task-image-uploads/<user-id>/<uuid>/backfill-backup/<original-etag>` に元のバイト列を条件付きで退避する。検証結果は同じ一時prefixの `backfill-result/<run-id>` に記録し、バッチが成功・同等サイズ以下の元画像・変更・削除・失敗の件数と削減容量を集計する。バックアップと結果は既存のR2ライフサイクルで1日後に期限切れになる。切り戻しが必要な場合は期限内にバックアップから元のMIME typeと所有者付きメタデータで復元する。現在の最終画像のETagを確認して条件付きPUTを使用し、削除された画像は復元しない。

ローカルWorkerを `npm run dev -- --ip 127.0.0.1 --port 8788` で起動し、ローカルバケットに旧形式画像を保存した状態で `npm run backfill -- --local` と `npm run backfill -- --local --apply` を実行すると、同じ処理をローカルのQueue・Images Bindingで検証できる。
