# 1Password への環境設定移行案

秘密値の保管先を 1Password Environments に集約し、開発では開発者のアカウント、共有 QA と本番では対象 Environment の読み取り権限だけを持つ Service Account で取得する。最初の対象は `taskly-auth` のローカル開発と共有 QA。Compose と配備スクリプトが環境設定を受け取る経路はサービスごとに異なるため、検証できた経路から順に切り替える。

## 現在の読み込み経路

| 対象 | 現在の経路 | 移行時に扱う箇所 |
| --- | --- | --- |
| Taskly ローカル | ルート `.env` をサービスの `env_file` として読み、`infra/.env` を Compose の変数展開に使う | Compose のサービス別 `environment`、Atlas・Airflow の操作、ルート `.env` を読む補助スクリプト。 [開発手順](../local-development.md) · [Compose](../../infra/docker-compose.yml) |
| Taskly 本番 | Actions の `PROD_ENV` に課題画像 R2・ガイダンス連携設定を合成し、ホストの `.env` と `infra/.env` に配備する | `prepare-prod-env.py`、`install-prod-env.sh` と、既存の設定に依存するデプロイ再調整・運用スクリプト。 [CI/CD](../initial-settings.md) · [本番ワークフロー](../../.github/workflows/deploy-prod.yml) · [再調整](ssh-deploy-reconciliation.md) |
| 認証ローカル・QA | ローカル API は `env_file: .env`。共有 QA は systemd タイマーで、CI が成功した `dev` の SHA を `/etc/taskly-auth-qa/qa.env` を指定して配備する | QA の Compose は必要な `QA_*` を明示している。Tunnel トークンは別ファイル。 [開発手順](https://github.com/asari194617/taskly-auth/blob/dev/README.md) · [QA](https://github.com/asari194617/taskly-auth/blob/dev/docs/qa.md) |
| 認証本番 | ホスト側 Compose が `.env.production` を使う。`age` 形式の場合は `auth_env.py` が Linux のメモリ上で復号する | API と UI の配備は別工程。既存のホスト側リリーススクリプトと暗号化された設定は切り戻しに使える。 [本番配備](https://github.com/asari194617/taskly-auth/blob/dev/docs/production-deploy.md) · [設定ローダー](https://github.com/asari194617/taskly-auth/blob/dev/scripts/auth_env.py) |
| 企業ガイダンス | API はホスト上の `.env.production` で非公開 R2 資料にアクセスする。UI 配備は Actions の `production-ui` 環境から R2 へ公開する | API の資料読み取り権限と UI のアップロード権限を独立して移す。 [ガイダンスの本番運用](https://github.com/asari194617/taskly-nnct-corp-guidance/blob/main/docs/deployment.md) |

規約サイトは静的サイトで、対象は公開 CI の R2 認証情報。環境リボンの入力は表示先を判定する公開設定。通常の PR CI は引き続きテスト用の値で動かす。`VITE_*`、`PUBLIC_*`、`NEXT_PUBLIC_*` などブラウザー向け設定には公開可能な値だけを使う。 [規約サイトの公開](https://github.com/asari194617/taskly-policy/blob/main/.github/workflows/publish.yml) · [環境リボン](https://github.com/asari194617/taskly-environment-ribbon) · [Vite](https://vite.dev/guide/env-and-mode) · [Astro](https://docs.astro.build/en/guides/environment-variables/) · [Next.js](https://nextjs.org/docs/app/guides/environment-variables)

## 1Password の準備

1. 1Password デスクトップアプリの **Developer > View Environments** で、利用者と権限の異なる開発・QA・本番の Environment を作る。QA では `taskly-auth-qa` を起点とする。既存ファイルから取り込む場合は、設定名を照合し、秘密値だけを Environment に登録する。公開 URL、ポート、イメージ SHA、機能フラグは各配備経路の設定に置く。秘密値を登録する際は、同じ値に依存するサービスと鍵の利用先も確認する。 [Environments](https://www.1password.dev/environments)
2. 開発者はデスクトップアプリの CLI 連携を有効にし、1Password CLI 2.41.0 以降の安定版を使う。Environment の **Manage environment > Copy environment ID** で取得対象を選ぶ。Codex で Environment や変数名を扱う場合は、1Password のローカル MCP を有効にしてアプリからアクセスを承認する。 [CLI 連携](https://www.1password.dev/cli/app-integration) · [2.41.0 のリリースノート](https://app-updates.agilebits.com/relnotes/CLI2/en/0/2410001) · [MCP セットアップ](https://www.1password.dev/environments/mcp-server)
3. 無人実行には、配備対象の Environment だけを読める Service Account を配備先ごとに作る。QA VM では systemd の `LoadCredentialEncrypted=` を使えるか確認し、サービスが実行時にトークンを読めるようにする。`OP_SERVICE_ACCOUNT_TOKEN` は取得に必要なプロセスだけに渡し、`op run` の子コマンドでは `env -u OP_SERVICE_ACCOUNT_TOKEN` で外す。Actions で利用する場合は対象の GitHub Environment の secret に置き、配備ジョブ内の取得ステップだけに渡す。 [Service Accounts](https://www.1password.dev/service-accounts/get-started) · [systemd credentials](https://man7.org/linux/man-pages/man5/systemd.exec.5.html)

## ローカル開発と共有 QA

1. 認証のローカル Go プロセスで `op run --environment "$TASKLY_AUTH_DEV_ENVIRONMENT_ID" -- go run ./cmd/auth` を試す。ループバックの開発 DB とメール送信先を用意する。資格情報を含む `AUTH_DSN`、`OAUTH_CLIENT_SECRET`、`AUTH_INTERNAL_TOKEN`、`TOTP_ENC_KEY` などを開発用 Environment に入れ、公開設定はシェルから渡す。Compose では起動前に `env_file` に依存する API の変数を棚卸しし、必要な名前だけ `environment` で渡す方式を開発環境で試す。`op run` が設定するのは子プロセスの環境変数。Compose の `--env-file` は変数展開に使われ、コンテナに渡すにはサービス側の指定が必要となる。1Password のローカル `.env` マウントは、単一の読み手がファイルを求める場合の選択肢。複数の読み手がいる Compose 経路は CLI 注入を使う。 [op run](https://www.1password.dev/cli/secrets-environment-variables) · [Compose の補間](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/) · [ローカルマウントの制約](https://www.1password.dev/environments/local-env-file#limitations)
2. 共有 QA では既存の `QA_DB_ROOT_PASSWORD`、`QA_DB_PASSWORD`、`QA_CLIENT_SECRET`、`QA_INTERNAL_TOKEN`、`QA_TOTP_KEY` を同じ値のまま登録する。QA の DB を初期化したときのパスワードと TOTP の暗号鍵を維持する。公開設定を別ファイル（例 `/etc/taskly-auth-qa/qa.settings.env`）に置き、Tunnel トークンは現行のファイルマウントで供給する。既存の `qa.env` は切り戻し用に root 所有・`0600` で保管する。 [QA VM セットアップ](https://github.com/asari194617/taskly-auth/blob/dev/docs/qa.md#qa-vm)
3. 配備スクリプトの Compose 呼び出しで 1Password から取得した値を使う。`qa_revision` は検証対象 SHA、`qa_compose_file` はそのリリースの `deploy/qa/compose.yaml`、`TASKLY_AUTH_QA_ENVIRONMENT_ID` は QA Environment の ID。以下は新経路の事前検証コマンドで、候補の起動前に実行する。

   ```bash
   QA_REVISION="$qa_revision" \
     op run --environment "$TASKLY_AUTH_QA_ENVIRONMENT_ID" -- \
     env -u OP_SERVICE_ACCOUNT_TOKEN docker compose \
       --env-file /etc/taskly-auth-qa/qa.settings.env \
       -f "$qa_compose_file" config --quiet
   ```

4. 必須値の欠落、1Password の認証失敗、到達不能の場合に、稼働中のサービスと `current` が変更されないことを確認する。候補を起動する一連の処理では同じ設定を使う。CI 成功確認、配備の排他、候補のヘルスチェック、`deploy/qa/smoke.py` を維持する。起動後の検証に失敗した場合は、1Password からの取得に依存せず、直前の SHA と保護した旧 `qa.env` を使って復旧する。復旧経路は 1Password の環境変数を継承しない状態で実行し、Compose のシェル環境による上書きを防ぐ。
5. OAuth、メールコード、回復フローを既存 QA スモークで確認し、TOTP を登録済みのテストユーザーでログインを確認する。リリース SHA が同じ場合、現行タイマーは設定だけの変更を適用しない。設定だけを更新する手順にも、通常配備と同じ排他・検証・切り戻しを設ける。実装 PR は `taskly-auth` の `dev` にマージし、QA の実機検証を記録する。

現行の QA Compose 定義で、旧形式の設定ファイルとプロセス環境に渡したダミー値が同じ Compose 設定を生成し、上記の秘密値がどれか一つでも欠けると構成検証に失敗することを確認した。QA VM の Compose でもダミー値で `config --quiet` が通った。実際の 1Password 認証・取得とコンテナ起動の検証は試験導入時に行う。

## 本番への展開と切り戻し

- **Taskly** は最初に `PROD_ENV` を用意する部分だけを移す。1Password で取得した名前付きの値を dotenv として正確にシリアライズし、R2・ガイダンス関連の既存の上書きと検証を経て、現行の `install-prod-env.sh` に渡す。JSON、空値、`$`、引用符を含む値の往復をダミー値で検証する。この段階は手入力の元データを移すもので、ホスト上の `0600` ファイルは配備と復旧に使う。ホストの平文ファイルを廃止する段階で、Compose の `env_file`、Atlas・Airflow・監視・バックアップ・復旧をまとめて検証する。 [設定の前処理](../../.github/scripts/prepare-prod-env.py) · [設定の配備](../../infra/ops/install-prod-env.sh) · [コードのみのリリース](no-ddl-code-release.md)
- **認証とガイダンス本番** は、QA で実証した取得経路を小さく展開する。認証は復号と配備の現行経路を復旧に利用できる。ガイダンスは非公開 R2 資料の取得と同時に、Taskly との OAuth 連携と UI 配信用 R2 の疎通を確認する。DB・Redis・OAuth の共有値、登録済み TOTP を復号する鍵、署名・暗号化鍵は保管先の変更と値のローテーションを別作業にする。 [認証の本番配備](https://github.com/asari194617/taskly-auth/blob/dev/docs/production-deploy.md) · [ガイダンスの切り戻し](https://github.com/asari194617/taskly-nnct-corp-guidance/blob/main/docs/deployment.md#ヘルス確認切り戻し)
- 各配備の合格条件は旧・新設定の必須キーが揃うこと、既存のヘルス・スモークが通ること、取得障害と候補失敗の両方で復旧できること。検証結果はキー名と成否だけを記録する。Compose の展開結果、コンテナの環境、平文の秘密値はログや成果物に出力しない。旧設定は復旧の確認が済んだ時点で整理する。
