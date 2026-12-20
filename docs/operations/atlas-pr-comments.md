# PR コメントでの Atlas 操作

`main` に向けた PR の API CI が起動すると、`apps/server/schema.sql` の差分がある場合は Atlas 操作の案内コメントが投稿されます。PR の更新時にも差分を確認し、案内は必要に応じて更新・削除されます。`atlas.hcl` の変更やスキーマ定義の削除・移動では、スキーマ保守手順を案内します。

同じリポジトリから `main` に向けた PR で、書き込み権限を持つメンバーが操作します。PR のブランチを最新の `main` に更新し、旧 API が適用後も動くことと、最新の復元可能なバックアップを確認します。

1. PR に `atlas plan` とコメントします。引数なしの場合、PR の最新コミットに GitHub が検証できる投稿者本人の署名が必要です。内容を確認した別の署名者や未署名のコミットでは `atlas plan <full-commit-sha>` を使います。
2. PR の返信に表示された SQL をレビューします。公開されている `main` と PR のスキーマ定義から同じ SQL を再現できた場合に、16 KiB まではコメント、それ以上は Artifact 内の `review.sql` で読めます。再現できなかった場合は、暗号化された `plan.sql.gpg` をダウンロードし、`gpg --decrypt plan.sql.gpg` で確認します。復号には `ATLAS_PLAN_KEY` を使います。
3. 最新の計画をレビューし、GitHub 上で PR の承認とチェックが揃ってマージ可能になったら、`atlas apply` とコメントします。投稿前に完了した同じ PR・コミット・ベースの最新の計画が選ばれます。特定の実行結果を指定する場合は `atlas apply <plan-run-id>` を使えます。
4. apply 成功の返信を確認し、この PR を `main` にマージします。通常の `deploy-prod` が適用済みの DB とスキーマソースを検証し、新しいリリースを確定します。

コメントを受け付けるときと本番 DB に適用する直前に、同じ PR コミットとベースに対する GitHub の承認状態とマージ可否を確認します。GitHub の判定が未確定の場合や取得できない場合も apply は停止します。[PR のセルフマージ](pr-self-merge.md)で使う GitHub App の承認は GitHub の判定に反映されます。投稿者は適用する SQL を手順 2 で確認してください。

Artifact の保持期間は 3 日です。PR のコミット、`main`、接続先 DB、適用予定の SQL が変わった場合は作り直します。apply から対象 PR のマージ・デプロイ完了までは、別のスキーマ適用を停止します。途中で DDL が失敗した場合は本番の実スキーマとマーカーを確認し、[復旧手順](recovery-drill.md)に従います。破壊的な変更や `atlas.hcl` の変更は別途レビューした [スキーマ保守](no-ddl-code-release.md#schema-maintenance)で扱います。

## GitHub Environments の設定

`atlas-plan` と `atlas-apply` を作り、ブランチポリシーを `main` に限定します。両方に同じ `ATLAS_PLAN_KEY`、`ATLAS_SSH_HOST_KEY`、`ATLAS_SSH_PLAN_KEY` を登録します。変数 `ATLAS_SSH_USER` を SSH ユーザー名に設定します。`ATLAS_SSH_PORT` の既定値は `22` です。`atlas-apply` にだけ `ATLAS_SSH_APPLY_KEY` を登録します。

SSH サーバーの `authorized_keys` では、各専用鍵に `restrict,command="timeout --kill-after=5 600 bash <workdir>/infra/ops/deploy-state.sh <atlas-plan|atlas-apply> <workdir>"` を設定します。公開鍵ごとに `atlas-plan` または `atlas-apply` の一方を指定します。両方の鍵でサーバーの同じデプロイディレクトリを使います。`ATLAS_SSH_HOST_KEY` は信頼できる経路で確認した ML-DSA-44 + Ed25519 ホスト公開鍵の、鍵種別と鍵データの部分です。

GitHub-hosted runner は [本番 SSH と共通の OIDC・Tailscale 設定](../initial-settings.md#本番デプロイ)（`MIRAI_TAILNET_HOST`、`TS_OAUTH_CLIENT_ID`、`TS_AUDIENCE`）で一時参加し、SSH で行データを含まないスキーマのスナップショットを取得し、使い捨ての MySQL 8.4 に読み込みます。Atlas で SQL を計画し、使い捨て DB に適用して適用後のダイジェストを計算します。本番側は適用前後のスキーマダイジェストを検証し、変更したスキーマソースのハッシュを `.atlas-schema-release` に記録します。通常デプロイと Atlas は同じ Actions 同時実行グループを使います。
