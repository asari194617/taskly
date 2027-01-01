# 本番環境のネットワークポート

Taskly は、ホスト上の Nginx リバースプロキシとローカル監視が必要とするポートだけをホストに公開します。Docker サービス同士は Compose の `default` ネットワーク上で、サービス名を使って通信します。

## 公開範囲

| ホストポート | バインド先 | 用途 |
| --- | --- | --- |
| `22/tcp` | Tailscale インターフェース | OpenSSH による管理とデプロイ |
| `80/tcp`、`443/tcp` | 外部公開 | Nginx の HTTP / HTTPS 入口 |
| `3063/tcp` | `127.0.0.1` のみ | Nginx の API 転送先 |
| `3064/tcp` | `127.0.0.1` のみ | ホスト内でのメトリクス取得 |
| `3066/tcp` | `127.0.0.1` のみ | Nginx の MCP 転送先 |
| `3070/tcp` | `127.0.0.1` のみ | 別サービスの taskly-auth API 転送先 |
| `3071/tcp` | `127.0.0.1` のみ | 別サービスの長岡高専企業ガイダンス Go API 転送先 |
| `3072/tcp`、`3075/tcp` | `127.0.0.1` のみ | Taskly Learn の API スロット |
| `3073/tcp` | `127.0.0.1` のみ | Taskly Learn の Nginx ゲートウェイ |
| `3074/tcp` | `127.0.0.1` のみ | SSH 転送経由の Taskly Dagu 管理画面 |

旧 Airflow・Prometheus 構成のポートは [旧監視構成](metrics-monitoring.md#旧-prometheus-構成) を参照してください。

認証の転送先は別の taskly-auth デプロイが管理します。Taskly の Compose ファイルはそのサービスやポートマッピングを作成しません。[長岡高専企業ガイダンス](../nnct-corp-guidance-development.md)の API にも専用の Compose 構成と DB があります。静的な Next.js UI は Cloudflare Workers Static Assets から配信するため、UI 用のホストポートは不要です。

MySQL（`3306`）、Redis（`6379`）、email-compose の gRPC（`50051`）はホストにマッピングしません。コンテナからは `db:3306`、`redis:6379`、`email-compose:50051` で接続します。

本番の GraphQL は、GitHub Actions 変数 `GRAPHQL_TRUSTED_PROXY_IP` に設定した接続元からのみ、Nginx が `proxy_set_header X-Real-IP $remote_addr;` で上書きするアドレスをレート制限に使います。この値には API コンテナから見た Nginx の送信元 IP を設定します。ホストの Nginx がループバックの公開ポートに接続する構成では、API の Docker ブリッジのゲートウェイです。ネットワークの再作成でゲートウェイが変わった場合は変数を更新して再デプロイします。

ホストとクラウドのファイアウォールは、明示的に許可したもの以外の着信を既定で拒否します。`80/tcp` と `443/tcp` は外部から許可し、`22/tcp` は Tailscale 経由で許可します。`3060`〜`3075` は外部ネットワークから許可しないでください。

## 検証

デプロイの前に、展開後の Compose 構成とリポジトリのポート公開方針を確認します。

```bash
docker compose --file infra/docker-compose.yml --file infra/docker-compose.prod.yml --file infra/docker-compose.dagu.yml --file infra/docker-compose.dagu.prod.yml config --quiet
```

旧監視構成のポート公開を検証するテストは `infra/ops/test-port-exposure.sh` です。

デプロイ後にホストのバインド先を確認します。

```bash
docker compose --file infra/docker-compose.yml --file infra/docker-compose.prod.yml --file infra/docker-compose.dagu.yml --file infra/docker-compose.dagu.prod.yml ps
ss -lnt
```

表のループバック専用ポートの Docker マッピングは `127.0.0.1` で、MySQL、Redis、email-compose のホストマッピングはありません。本番ネットワークの外にあるマシンから、以前に公開していた範囲を確認します。

```bash
for port in 3060 3061 3063 3064 3065 3066 3067 3068 3069 3070 3071 3072 3073 3074 3075; do
  nc -z -w 2 <production-host> "$port" && echo "$port unexpectedly open"
done
```

最後に Nginx 経由で公開 HTTPS エンドポイントを確認します。ループバック専用の転送先ポートに直接接続して確認しないでください。

## Nginx のセキュリティ基準

公開リバースプロキシでは Nginx の安定版 1.30.7 以降、メインライン 1.31.9 以降、または後続リリース系列を使います。これらは 2026-11-18 に公開されたセキュリティ修正を含みます。基準を設けた時点で Ubuntu の配布パッケージには公表された問題が残っていたため、通常のパッケージ更新後もアップストリームのバージョンを確認してください。

保護された `main` の `production-nginx-maintenance` ワークフローで、インストール済みのバイナリとパッケージ候補を確認します。`upgrade` は基準を下回る候補を拒否し、設定を検証し、Nginx を停止せず再読み込みして、サービスが稼働し続けることを確認します。パスワードなしで sudo を使えないホストでは `inspect` が設定検証のスキップを報告するため、更新前後に対話的に `nginx -t` を実行します。
