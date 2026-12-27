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

リモート MCP と stdio ブリッジで同じツールを利用できます。

### 課題とアカウント

| ツール | 引数 |
| --- | --- |
| `tasks_list` | `limit?`, `offset?`, `search?`, `scope?`, `subject_id?` |
| `tasks_create` | `title`, `subject_id`, `deadline`, `description?`, `type?`, `is_require_hand_in?`, `is_self_check_required?`, `is_completion_disabled?`, `deadline_since?`, `deadline_until?` |
| `tasks_update` | `id`, `patch` |
| `tasks_delete` | `id` |
| `user_get` | `id` |
| `user_update` | `id`, `patch`（本人の `display_name` または `notification_lang`。言語は `ja` または `en`） |

`tasks_list` は課題のタイトル・説明・科目 ID と日英の科目名 (`subject_name_ja` / `subject_name_en`)、種別、提出・自己採点・完了入力の設定、期限と時限、登録者 ID、登録・更新日時、添付画像のキーと閲覧 URL を返します。画像の閲覧 URL は発行から15分間有効です。

- `scope: "all"` を指定すると、他のユーザーが登録した公開課題も含めて取得できます。省略時または `scope: "own"` の場合は本人が登録した課題を返します。いずれも非表示課題は除外され、期限を問わず ID の降順で取得できます（最大500件ずつ）。
- `subject_id` を指定すると、その教科の課題に絞り込みます。
- 各課題の `is_completed` と `completed_at` は認証された本人の完了状況と完了日時です。未完了または完了入力が無効な課題では `false` と `null` が返ります。
- 例えば、自分の未完了課題を確認するには `tasks_list` を `{ "scope": "all" }` で呼び出し、`is_completed` と `is_completion_disabled` を確認してください。

`AUTH_PROFILE_EXTERNAL=1` の環境では表示名は taskly-auth で変更します。
MCP からの表示名更新は HTTP 409 になり、通知言語の更新は利用できます。

### 時間割と年間行事

| ツール | 引数 | 取得内容 |
| --- | --- | --- |
| `academic_terms` | なし | 公開済みの学期と各学期のクラス |
| `academic_timetable` | `term_id?`, `cohort_id?`, `from?`, `to?` | クラスの授業日・時限・教室と関連行事。休講、振替、教室変更を反映 |
| `academic_search_courses` | `term_id?`, `cohort_id?`, `search?`, `subject_id?`, `limit?`, `offset?` | 科目の検索結果。登録済みのシラバスへのリンクや関連する Taskly の教科 ID を含む |
| `academic_events` | `cohort_id?`, `from?`, `to?`, `limit?`, `offset?` | 年間行事予定。クラスを指定するとそのクラスに関係する行事 |
| `ical_settings` | `kind`, `cohort_id?` | 種類を選択した Taskly の iCal 設定画面へのリンク |

`academic_timetable` は、既定で電子制御工学科4年（`ec4`）を優先し、日本時間の現在の学期と週を選びます。別の学期やクラスを指定する場合は `academic_terms` で ID を確認できます。応答の期間は選んだ学期の範囲内です。`academic_events` の既定の範囲は日本時間の当月です。`from` と `to` は `YYYY-MM-DD` で、両端の日付を含みます。片方だけを指定すると、その日だけを取得します。時間割は最大31日間、年間行事は最大366日間を指定できます。

`academic_search_courses` は公開済みの学期をまとめて検索でき、学期やクラスで絞り込めます。`search` は科目名・科目コード・別名・担当教員名を検索します。結果に関連する `subjectId` がある場合は、`tasks_list` の `subject_id` に指定できます。例えば `{"subject_id":42,"scope":"all"}` は、教科 ID `42` の閲覧可能な課題を返します。科目と年間行事は既定で20件ずつ、最大50件ずつ取得できます。続きがある場合は応答の `nextOffset` を次回の `offset` に指定します。

`ical_settings` の `kind` は課題の `tasks`、授業時間割の `timetable`、年間行事予定の `events` です。`cohort_id` は `timetable` を指定したときに使えます。例えば `{"kind":"timetable","cohort_id":"ec4"}` で電子制御工学科4年を選択した設定画面を開けます。ユーザー固有の購読 URL は、リンク先でログインしたうえで発行します。[iCal フィード](ical-feed.md)

HTTP API の詳細は [MCP README](../apps/mcp/README.md) を参照してください。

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

stdio で公開するツールは実行ファイルに含まれます。旧版のブリッジから時間割などのツールを使うには、最新の実装をビルドしてクライアントを再起動します。[stdio ブリッジのビルド手順](../apps/mcp/README.md#stdio-ブリッジ)

## トラブルシュート

- 接続先は `/mcp` まで含め、Streamable HTTP を選択してください。
- HTTP 401 の場合はトークンの有効期限または OAuth の接続状態を確認します。
- HTTP 403 の場合は課題の操作権限・アカウント状態・Taskly の利用規約同意を確認します。
- HTTP 429 の場合は `Retry-After` に従ってください。

トークンを設定ファイルに保存する場合は所有者のみがアクセスできる権限にし、ログ・Issue・PR・チャットに貼り付けないでください。
