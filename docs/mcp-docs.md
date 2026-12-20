# Taskly MCP サーバー利用ガイド

Taskly v2 のリモート MCP は Streamable HTTP に対応しています。クライアントから `https://mcp.taskly.iy0306.com/mcp` に直接接続できます。

## 接続方法

OAuth が有効になっている環境の ChatGPT では、Taskly のカスタム MCP プラグインを開き、Taskly アカウントでログインして MCP アクセスを許可します。

Bearer ヘッダーを指定できるクライアントでは、Web UI の **設定 > MCP** でトークンを発行します。JSON 形式の設定例は次のとおりです。クライアント固有のフィールド名は各クライアントの設定に合わせてください。

```json
{
  "mcpServers": {
    "taskly": {
      "type": "http",
      "url": "https://mcp.taskly.iy0306.com/mcp",
      "headers": { "Authorization": "Bearer <YOUR_PLAIN_TOKEN>" }
    }
  }
}
```

トークンの有効期限と失効は従来の設定画面で管理できます。OAuth の許可・解除は接続先のプラグインから操作します。

## 提供ツール

- `tasks_list`: `{ limit?, offset?, search? }`
- `tasks_create`: `{ title, subject_id, deadline, description?, type?, is_require_hand_in?, is_self_check_required?, is_completion_disabled?, deadline_since?, deadline_until? }`
- `tasks_update`: `{ id, patch }`
- `tasks_delete`: `{ id }`
- `user_get`: `{ id }`
- `user_update`: `{ id, patch: { display_name?, notification_lang? } }`（本人のみ。`notification_lang` は `ja` または `en`）

`AUTH_PROFILE_EXTERNAL=1` の環境では表示名は taskly-auth で変更します。
MCP からの表示名更新は HTTP 409 になり、通知言語の更新は利用できます。
HTTP endpoint の詳細は [MCP README](../apps/mcp/README.md) を参照してください。

## ローカルで使う

[ローカル開発手順](local-development.md)に従って環境変数を設定し、Atlas でスキーマを適用してから API と MCP を起動します。

```bash
infra/ops/apply-schema.sh
docker compose -f infra/docker-compose.yml up -d --build --wait server mcp
curl -fsS http://localhost:3066/readyz
```

MCP クライアントの URL は `http://localhost:3066/mcp` です。既存の MCP トークンを `Authorization: Bearer ...` に設定します。

## OAuth の設定と本番配備

1. taskly-auth に Taskly 専用 OAuth クライアントの実装を配備します。`OAUTH_TASKLY_MCP_RESOURCE` に公開 MCP URL、`OAUTH_TASKLY_MCP_REDIRECT_URI` に ChatGPT 管理画面が表示する正確な callback URL を設定します。
2. Taskly の API・MCP に共通の `.env` で `MCP_OAUTH_RESOURCE=https://mcp.taskly.iy0306.com/mcp` を設定します。本番 CI では GitHub Actions 変数 `MCP_OAUTH_RESOURCE` に同じ URL を登録します。ワークフローは HTTPS の canonical `/mcp` URL を検証して API と MCP の環境設定へ反映します。既存の `AUTH_ISSUER`、`AUTH_CLIENT_ID`、`AUTH_CLIENT_SECRET` を使います。OAuth 設定を空のままにすると MCP トークンのみ利用できます。
3. ChatGPT のカスタム MCP プラグインの URL を `https://mcp.taskly.iy0306.com/mcp`、認証方式を OAuth、固定公開クライアント ID を `taskly-mcp-chatgpt` として設定します。認可は PKCE S256 と `taskly:mcp` scope を使用します。
4. 入口の HTTPS リバースプロキシが `/mcp`、`/.well-known/oauth-protected-resource` と `/.well-known/oauth-protected-resource/mcp`、既存の REST・healthcheck を MCP へ転送することを確認します。ホスト TCP `3066` は loopback のみに公開し、Authorization を転送します。認証情報をアクセスログに記録しないでください。
5. 公開 `/readyz`、OAuth メタデータ、未認証の `/mcp` の HTTP 401 と `WWW-Authenticate`、実際のログイン・ツール呼び出しを確認します。

本体の MCP と API は同じ OAuth リソースサーバーとして動作します。API は OAuth access token の issuer、audience、scope、client ID、期限とユーザー状態を検証し、既存の課題所有権と同意・権限チェックを適用します。今回の変更は既存スキーマを使用します。

## 既存の stdio クライアント

従来の `taskly-mcp` ブリッジも利用できます。ビルド済みクライアントのインストールは [配布ガイド](../apps/mcp-client-files/README.md) を参照してください。設定に `TASKLY_MCP_BASE_URL=https://mcp.taskly.iy0306.com` と `TASKLY_MCP_TOKEN` を指定します。

## トラブルシュート

- 接続先は `/mcp` まで含め、Streamable HTTP を選択してください。
- HTTP 401 の場合はトークンの有効期限または OAuth の接続状態を確認します。
- HTTP 403 の場合は課題の操作権限・アカウント状態・Taskly の利用規約同意を確認します。
- HTTP 429 の場合は `Retry-After` に従ってください。

トークンを設定ファイルに保存する場合は所有者のみがアクセスできる権限にし、ログ・Issue・PR・チャットに貼り付けないでください。
