# API の使い分け

| 用途 | インターフェース | 認証 |
| --- | --- | --- |
| Web と将来のアプリ画面で扱う課題、ユーザー設定、管理画面の通常操作 | GraphQL | セッション Cookie |
| 外部アプリからの公開課題 API | REST `/tasks`, `/users/me` | `X-API-Key` |
| 現行 Web ログイン | API の REST `/auth/oauth/start`・`/auth/oauth/callback` と taskly-auth | OAuth state / PKCE、API のセッション Cookie |
| 認証方法・プロフィール・セキュリティ設定 | taskly-auth の画面と API | 認証サービスのセッション |
| 旧ログイン、2FA、パスキーの開始・完了 | REST（所有権フラグで制限） | 手順に応じた Cookie / challenge |
| Web Push の購読・解除、VAPID 公開鍵、通知端末管理 | REST `/push` | セッション Cookie（一部公開） |
| 授業時間表・シラバスの参照、学期単位の編集 | REST `/academic`・`/admin/academic` | セッション Cookie（編集は admin / manager） |
| MCP からの学期・時間割・科目・年間行事の参照、iCal 設定への導線 | REST `GET /academic/terms`・`GET /academic/mcp/{timetable,courses,events,ical-settings}` | MCP トークン／Taskly 専用 OAuth |
| 課題・授業時間割・年間行事予定の iCal | REST `/ical/{token}.ics` | アカウント固有の購読トークン |
| Webhook、Teams とメールの受信 | REST | 専用トークンまたは署名 |
| ヘルスチェック | REST | なし |
| MCP ツール | MCP サーバーの Streamable HTTP `/mcp`・互換 REST | MCP トークン／Taskly 専用 OAuth |

認証サービスは [taskly-auth](https://github.com/asari194617/taskly-auth) で管理します。このリポジトリの Compose には含めません。
API は認証後のセッションを管理し、ユーザー投影を同期します。
[ローカル設定](local-development.md)、[所有権ゲート](auth-identity-write-inventory.md)、
[プロフィール同期](account-profile-ownership.md)を参照してください。

## 現行 Web の例外

- 通知設定 (`/settings/notification-methods`, `/settings/notification-types`) とモデレーション画面 (`/admin/moderation`) は既存の REST を使用する。機能を変更する際に GraphQL への移行を判断する。
- Web Push のブラウザ購読はブラウザ API の結果をそのまま送る手順であり、REST を使う。
- REST の認証失敗は HTTP 401。GraphQL もセッション欠落を HTTP 401 として返す。Web はエラー文言を認証判定に使わない。

## 課題操作の契約

- Go サーバーの REST と GraphQL は同じ一覧処理を使う。通常ユーザーに非表示課題は返さず、admin / manager は取得できる。更新・削除にも同じ閲覧条件と権限判定を適用する。
- 一覧の標準件数は20、最大200。`cursor_deadline` は `YYYY-MM-DD`、`cursor_id` は正の整数文字列。日付カーソルを指定する場合は ID も必要。
- REST・GraphQL の `subject_id` は教科IDで完全一致し、期限切れも対象にします。`overdue` や検索語を併用すると該当条件も適用します。
- 通常一覧（`q` なし、`overdue=false`）は期限が今日以降の課題を返す。空白だけの `q` も通常一覧と同じ。検索語がある場合はタイトルまたは説明に一致する課題を期限日に関係なく返し、`effective_deadline ASC, id ASC` で並べる。`next_cursor` の期限日と ID を次ページへ渡す。明示的な `overdue=true` は期限切れだけを期限日・ID の降順で返す。どの場合も閲覧権限と非表示条件を先に適用する。
- GraphQL の `tasks(enrolled_electives_only: true)` は、令和9年度以降の選択科目について、本人の同年度履修プランに希望が入力済みのとき、希望した科目だけを表示対象にします。未入力の年度は全科目が対象です。この引数を省略した場合は科目による絞り込みを行いません。
- MCP の課題一覧は ID 降順の offset/limit ページング（最大500件）を使う。既定の `scope=own` は本人が登録した課題、`scope=all` は他のユーザーが登録した課題も含み、いずれも非表示課題は返さない。`subject_id` で教科 ID に完全一致する課題に絞り込める。科目名・添付画像情報・本人の完了状況も返す。更新・削除は所有者の課題に限定する。
- MCP の課題操作は MCP トークンまたは Taskly 専用リソース向け OAuth トークンを同じリソースサーバーの Go API `/tasks` に転送する。OAuth は API の限定ルートでのみ受け付け、taskly-auth でイントロスペクションする。Go サーバー側が所有者スコープ、権限、入力検証、課題通知を担当する。MCP の本人情報読取は DB 経路を使い、更新は Go API の `PATCH /users/me` に転送する。`AUTH_PROFILE_EXTERNAL=1` の環境では表示名の更新を拒否し、通知言語は引き続き変更できる。

## MCP からの時間割と年間行事の参照

時間割、科目検索、年間行事は、MCP サーバーが認証されたユーザーの資格情報で Go API に問い合わせて取得する。`ical_settings` の応答は Web 設定へのリンクで、購読 URL の発行と失効は本人の Web セッションで行う。[MCP ガイド](mcp-docs.md#時間割と年間行事)
