# R2 の公開ドメインの検索インデックス制御

Taskly 認証 UI、企業ガイダンス UI、CDN は Cloudflare R2 のカスタムドメインで公開しています。HTML の robots メタタグに加え、Cloudflare のレスポンスヘッダー変換ルールで HTML、静的ファイル、エラーレスポンスに検索インデックス制御を適用します。

## Cloudflare の設定

`iy0306.com` の「ルール → 概要 → レスポンス ヘッダー変換ルール」で、次のルールを有効にします。

| 項目 | 設定値 |
| --- | --- |
| ルール名 | `taskly-r2-noindex` |
| 操作 | スタティック設定（Set static） |
| ヘッダー名 | `X-Robots-Tag` |
| 値 | `noindex, nofollow` |
| 順序 | 最後 |

カスタムフィルタ式は以下のとおりです。

```text
(http.host in {"cdn.taskly.iy0306.com" "nnct-corp-guidance-2026.taskly.iy0306.com" "auth.taskly.iy0306.com"})
```

認証 UI と企業ガイダンス UI の既存のセキュリティヘッダールールと併用します。3 ホストの DNS は Cloudflare プロキシを有効にします。検索クローラーがヘッダーを確認できるように、robots.txt で対象 URL のクロールを一律に禁止しないでください。

## 反映確認

設定を変更したらリポジトリのルートから次を実行します（curl 7.84 以降が必要です）。

```sh
bash infra/ops/verify-r2-noindex.sh
```

実際の公開 URL に GET を送信し、HTML、YAML、画像、JavaScript、CSS、画面遷移用テキストと 404 レスポンスの HTTP ステータスおよび `X-Robots-Tag` を検査します。Cloudflare のリダイレクトルールが適用される場合は転送後の応答を検査します。

ルールを切り戻す場合は、Cloudflare で `taskly-r2-noindex` のみを無効化します。

- [Cloudflare のレスポンスヘッダー変換ルール](https://developers.cloudflare.com/rules/transform/response-header-modification/)
- [Google の noindex による検索インデックス制御](https://developers.google.com/search/docs/crawling-indexing/block-indexing)
