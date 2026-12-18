# 課題画像

課題の作成・編集時に JPEG、PNG、WebP、GIF を最大5枚添付できる。画像データは API コンテナを経由せず、ブラウザーから Cloudflare R2 に直接送信する。

## フロー

```mermaid
flowchart TD
    B[Webブラウザー] <-->|画像ID・署名付きURL・処理状態| A[API]
    B -->|直接PUT| R1[R2 一時保存]
    R1 -->|PutObject通知| Q[Queues]
    Q --> W[画像最適化Worker]
    W <-->|デコード・リサイズ・WebP変換| I[Images Binding]
    W --> R2[R2 最適化済み画像]
    R2 --> C[署名付きCDN配信]
    C --> B
```

1. Webは画像のMIME typeとサイズを `POST /task-images/presign` に送る。APIは最大サイズ（既定10 MiB）とMIME typeを検証し、課題に保存する `task-images/<user-id>/<uuid>` の画像IDと、`task-image-uploads/<user-id>/<uuid>` への10分間有効な署名付きPUT URLを返す。
2. Webは署名対象ヘッダー（`Content-Type`、`X-Amz-Meta-Owner-Id`、`If-None-Match: *`）を付け、R2に直接PUTする。条件付きPUTで同じ一時キーへの上書きを防ぐ。
3. R2は一時キーの `PutObject` イベントをQueueに送る。Workerは実サイズ・所有者・画像形式を検証し、Images Bindingで長辺2048px以下を目安にWebP（quality 80、アニメーションを保持）へ変換する。変換後のサイズが元より大きい場合は、デコードを確認した元の画像形式を採用する。
4. Workerは画像IDのキーに小さい表現を条件付きで保存する。成功後は元画像のバイト列を空の処理済みマーカーに置き換える。再送される通知は既存の最終画像を上書きしない。一時キーと失敗マーカーはR2のライフサイクルで1日後に削除する。
5. Webは認証付き `GET /task-images/status?key=...` で `processing`・`ready`・`failed` を確認する。最適化完了後に `createTask` / `updateTask` へ画像IDを渡す。APIは最終画像の存在・所有者・MIME type・実サイズを再検証する。失敗または120秒でタイムアウトした場合は画像ごとに再試行できる。
6. 課題一覧では15分間有効な署名付きCDN URLを返す。Workerは署名とR2オブジェクトの存在・ETagを検証してから、エッジキャッシュを利用して配信する。ブラウザーへは `private, no-store` を返す。CDN未設定時は従来の署名付きR2 GET URLを使用する。

既存の `task-images/` キーとデータベースはそのまま利用できる。[既存画像の一括最適化](../../cloudflare-task-images/README.md#既存画像の一括最適化)では、変換後の画像が小さくなる場合にETagによる条件付きPUTで同じ画像IDへ保存し、元のバイト列は一時prefixへ1日間退避する。最適化が有効な場合だけ一時キーに書き込む。最適化前の画像を最終画像として課題に関連付けることはできない。

作成・編集フォームでは shadcn/ui の `Attachment` にファイル名と画像プレビューを表示する。作成・保存を押すと、署名付きURLの取得中とR2応答待ちは「処理中」、転送中は `XMLHttpRequest.upload` の実測値から割合とプログレスバーを表示する。転送量が取得できない場合は割合を付けない。R2の成功応答後は「画像を最適化中」、最終画像を確認すると「アップロード完了」、失敗時は画像ごとにエラーを表示する。状態表示は日本語・英語に対応する。

送信中は入力、画像の追加・削除、保存の連打を無効にする。複数画像の一部が失敗しても全転送の終了を待ってからフォームを戻す。成功した画像のキーはフォーム内に保持し、再試行時は未送信・失敗画像だけをアップロードする。課題の保存に失敗した場合も送信済み画像を再利用する。画像の順番は選択順を維持する。

SVG は active content を含められるため許可しない。サイズ制限はクライアントとAPIの両方で検証し、最終的には課題保存時の `HeadObject` の実サイズで判定する。

課題カードの画像をクリックすると、ページ遷移せずダイアログでプレビューする。拡大・縮小（25〜400%、100%は画面内に収まる表示）、画面に合わせる、ダウンロード、画像コピー、新しいタブで開く操作に対応する。拡大画像はスクロールして全体を確認でき、Escape・閉じるボタン・背景クリックで閉じる。画像操作で課題の完了状態は変わらない。画像コピーはPNG形式に変換し、非対応ブラウザーや権限拒否・取得失敗を画面内で通知する。

ダウンロード・コピーは署名付きGET URLを `fetch` するため、R2のCORSには本番originからの **GET** 許可も必要。既存バケットのPUT許可を保持してGETを追加する。CDNを利用する場合のコピー・ダウンロードはWorkerが返すCORSヘッダーに従う。バケットは非公開のままとする。

## 設定

ローカル開発では [`cf dev` で起動する R2](../local-development.md#cloudflare-local-development)を利用できる。

本番の API の環境変数に以下を設定する。

```dotenv
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_BUCKET=taskly-task-images
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
TASK_IMAGE_MAX_BYTES=10485760
TASK_IMAGE_OPTIMIZATION_ENABLED=1
TASK_IMAGE_CDN_URL=https://cdn.taskly.iy0306.com/task-image-cdn
TASK_IMAGE_CDN_SECRET=...
```

本番では GitHub の `production` environment に `TASK_IMAGES_R2_ENDPOINT`、`TASK_IMAGES_R2_BUCKET`、`TASK_IMAGES_R2_ACCESS_KEY_ID`、`TASK_IMAGES_R2_SECRET_ACCESS_KEY` を専用Secretsとして保存する。デプロイ時に `.github/scripts/prepare-prod-env.py` が4項目を既存の `PROD_ENV` に組み込み、同名の設定を置き換える。専用Secretsを使わず `PROD_ENV` に4つの `R2_*` 設定を含めてもよい。専用Secretsを使う場合は4項目すべてが必須となる。デプロイ前の `.github/scripts/require-prod-env.sh` が未設定・空値を検出して停止する。リポジトリの同名 Secrets は公開MCPクライアントの配信用であり、APIコンテナには自動で渡らない。課題画像には配信用CDNと別の非公開バケットを使用する。Worker・Queueの初期構築および有効化は[画像Workerの運用手順](../../cloudflare-task-images/README.md)を参照する。

Webの `apps/web/public/_headers` では、署名付きURLのバケットoriginを `connect-src`（アップロード）と `img-src`（表示）の両方で許可する。バケットやアカウントを変更する場合は、CSPと `apps/web/scripts/check-security-headers.mjs` の許可originも更新する。

R2 API token は対象バケットの Object Read & Write のみに限定する。バケットは非公開のままとし、Web の本番originからの直接 PUT と GET を許可するCORSポリシーを設定する。

```json
[
  {
    "AllowedOrigins": ["https://taskly.iy0306.com"],
    "AllowedMethods": ["PUT", "GET"],
    "AllowedHeaders": ["content-type", "x-amz-meta-owner-id", "if-none-match"],
    "ExposeHeaders": ["etag"],
    "MaxAgeSeconds": 3600
  }
]
```

課題作成まで進まなかった最終画像は孤立オブジェクトになるため、DBの画像キーと照合して未関連オブジェクトだけを削除する定期ジョブを運用する。課題の通常削除時はAPIが最終R2オブジェクトを削除し、アカウント消去時はAirflowワーカーが最終・一時・失敗のユーザーprefixをまとめて削除する。DB移行は `0032_task_images.sql` を適用する。
