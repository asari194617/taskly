# Taskly MCP サービス

このパッケージにはリモート MCP と既存クライアント向けの HTTP API・stdio ブリッジがあります。

- `/mcp` で Streamable HTTP を提供し、MCP トークンまたは Taskly 専用 OAuth トークンで認証する Go HTTP サービス
- HTTP の各操作を MCP ツールとして公開する MCP stdio ブリッジ

## HTTP API

Compose のサービス名は `mcp` です。ローカル開発では `http://localhost:3066` で利用できます。

HTTP プロセスは、認証や DB クエリを行う前に、直接接続する IP アドレスごとに毎分 300 リクエストまで受け付けます。上限超過時は `Retry-After` を含む HTTP 429 を返します。DB へアクセスしない `/healthz` を除く全ルートが同じ上限を共有し、`/readyz` も対象です。転送元 IP を示すヘッダーやトークンを変えても上限は変わりません。同じリバースプロキシを使うクライアントは、そのプロキシの上限を共有します。カウンターはプロセスごとに保持し、再起動時にリセットします。

| メソッド | パス | 認証 |
| --- | --- | --- |
| GET | `/healthz` | 不要 |
| GET | `/readyz` | 不要 |
| POST | `/mcp` | `Authorization: Bearer …` |
| GET | `/.well-known/oauth-protected-resource` および `/.well-known/oauth-protected-resource/mcp` | 不要（OAuth 設定時） |
| GET, POST | `/tasks` | `X-MCP-Token` |
| PATCH, DELETE | `/tasks/:id` | `X-MCP-Token` |
| GET, PATCH | `/users/:id` | `X-MCP-Token` |
| GET | `/academic/terms`、`/academic/mcp/timetable`、`/academic/mcp/courses`、`/academic/mcp/events`、`/academic/mcp/ical-settings` | `X-MCP-Token` |

`PATCH /users/:id` で更新できるのは、トークン所有者の `display_name` と `notification_lang`（`ja` または `en`）です。Go API がリクエストを検証して適用します。`AUTH_PROFILE_EXTERNAL=1` の場合、表示名の更新は HTTP 409 を返すため、taskly-auth で変更してください。通知言語は引き続き変更できます。アカウント削除、登録、ポリシーへの同意は `user_update` では変更できません。

サーバーは受け取ったトークンの SHA-256 ハッシュを計算し、`mcps.hashed_token` と照合します。トークンは Web 画面の **設定 > MCP** から発行できます。課題の操作と通知は Go API が処理します。`GET /tasks` は既定で本人が登録した課題を返し、`scope=all` では他のユーザーが登録した公開課題も取得できます。各課題には日英の科目名と画像情報、本人の完了状況 (`is_completed`, `completed_at`) が含まれます。更新・削除は本人が登録した課題に限り、メイン API の課題権限に従います。課題を削除できるのは、削除権限を明示的に付与されたユーザーか、管理者・マネージャーです。非表示の課題はこの API に公開しません。

学期・時間割・科目・年間行事の取得は、同じユーザー資格情報で Go API に転送します。`/academic/mcp/ical-settings` は、種類を選択した Taskly の iCal 設定画面へのリンクを返します。購読 URL の発行と失効は、ログインした Web の設定画面で行います。[ツールと引数](../../docs/mcp-docs.md#時間割と年間行事)

```bash
curl -fsS http://localhost:3066/healthz
curl -fsS http://localhost:3066/readyz
curl -fsS -H "X-MCP-Token: $TASKLY_MCP_TOKEN" \
  'http://localhost:3066/tasks?scope=all&subject_id=42'
curl -fsS -H "X-MCP-Token: $TASKLY_MCP_TOKEN" \
  'http://localhost:3066/academic/mcp/timetable?cohort_id=ec4'
```

`/healthz` はプロセスが応答することを確認します。`/readyz` は短いタイムアウトで MySQL にクエリを実行し、Go API の `/readyz` にも HTTP で接続します。どちらかに失敗すると HTTP 503 を返します。Compose とデプロイの検証には `/readyz` を使います。依存サービスに障害がある場合はコンテナを異常と判定しますが、生存確認のエンドポイントを使った再起動は行いません。

## Streamable HTTP

`/mcp` は stateless で、各 POST リクエストに Bearer トークンが必要です。SSE を開始する GET は HTTP 405 を返します。ブラウザー由来の Origin ヘッダーを拒否します。リモート MCP と stdio ブリッジは同じツールを公開します。

`MCP_OAUTH_RESOURCE` が設定されている場合、`AUTH_ISSUER` を OAuth 認可サーバーとして公開します。Taskly API は OAuth トークンの本人・リソース・scope・期限を検証します。課題操作と時間割などの取得は、どちらも同じ本人の資格情報で処理します。設定・公開手順は [MCP ガイド](../../docs/mcp-docs.md) を参照してください。

## ローカル開発

CI と同じ検証には `go.mod` に記載の Go を使います。依存サービス全体の起動とスキーマの初期化は[ローカル開発ガイド](../../docs/local-development.md)に従ってください。以下は `apps/mcp` で実行します。

```bash
go test ./...
go build ./...
go run ./cmd/taskly-mcp-server
```

HTTP サーバーが参照する環境変数は以下のとおりです。

- `MCP_HOST`（既定値 `0.0.0.0`）
- `MCP_PORT`（既定値 `3066`）
- `DB_HOST`、`DB_PORT`、`MYSQL_USER`、`MYSQL_PASSWORD`、`MYSQL_DATABASE`
- `TASKLY_API_BASE_URL`（Compose 内の既定値は `http://server:8080`）

Compose 内では `DB_HOST=db` と `DB_PORT=3306` を使います。標準の Compose 構成は MySQL をホスト側に公開しないため、MCP をホストで起動するにはトンネルかポートマッピングを設定してください。Compose の外で起動する場合、`TASKLY_API_BASE_URL` に Go API の URL（例：`http://localhost:3063`）を指定します。

## stdio ブリッジ

```bash
go build -o ./bin/taskly-mcp ./cmd/taskly-mcp
```

ブリッジが参照する環境変数は以下のとおりです。

- `TASKLY_MCP_BASE_URL`（既定値 `http://localhost:3066`）
- `TASKLY_MCP_TOKEN`（推奨）または `MCP_TOKEN`

MCP クライアントの `command` にビルドした実行ファイルの絶対パスを指定します。Windows では出力名の末尾に `.exe` を付けます。クライアントの設定例は `gemini.settings.example.json` を参照してください。ビルド済みクライアントのインストール方法と本番 URL は [MCP ガイド](../../docs/mcp-docs.md)を参照してください。
