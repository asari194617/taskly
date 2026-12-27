import { TASKLY_MCP_URL, tasklyMcpClientConfig } from "../../lib/mcp-connection";

const clientConfig = tasklyMcpClientConfig();

export default function McpPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-8 sm:px-6">
      <header className="space-y-3">
        <a
          href="/settings/mcp"
          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          MCP 設定に戻る
        </a>
        <h1 className="text-3xl font-bold tracking-tight">MCP サーバー</h1>
        <p className="text-muted-foreground">
          対応する MCP クライアントから、Taskly の課題を確認・操作できます。
        </p>
      </header>
      <section className="space-y-3" aria-labelledby="mcp-values">
        <h2 id="mcp-values" className="text-xl font-semibold">
          接続に使う設定値
        </h2>
        <dl className="grid gap-3 rounded-lg border bg-card p-5 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">接続先 URL</dt>
          <dd>
            <code className="break-all">{TASKLY_MCP_URL}</code>
          </dd>
          <dt className="text-muted-foreground">接続方式</dt>
          <dd>Streamable HTTP</dd>
        </dl>
      </section>
      <section className="space-y-3" aria-labelledby="mcp-steps">
        <h2 id="mcp-steps" className="text-xl font-semibold">
          接続までの流れ
        </h2>
        <div className="space-y-3 rounded-lg border bg-card p-5 text-sm leading-7">
          <h3 className="font-semibold text-base">ChatGPT（OAuth）</h3>
          <p className="text-muted-foreground">OAuth に対応する環境では、Taskly アカウントで接続できます。</p>
          <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
            <li>
              ChatGPT のプラグインから Taskly のカスタム MCP
              サーバーを追加するか、管理者が登録済みのプラグインを開きます。
            </li>
            <li>接続時に Taskly アカウントでログインし、課題や本人情報へのアクセスを許可します。</li>
            <li>ChatGPT で Taskly を選択し、課題一覧を表示して接続を確認します。</li>
          </ol>
        </div>
        <div className="space-y-3 rounded-lg border bg-card p-5 text-sm leading-7">
          <h3 className="font-semibold text-base">MCP トークン（Bearer 認証）</h3>
          <p className="text-muted-foreground">Bearer ヘッダーを設定できるクライアント向けです。</p>
          <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
            <li>
              <a href="/settings/mcp" className="font-medium text-primary underline-offset-4 hover:underline">
                設定 → MCP
              </a>{" "}
              でトークンを発行します。発行直後に表示されるトークンをコピーしてください。
            </li>
            <li>
              以下は JSON 形式の設定例です。<code>&lt;issued token&gt;</code>{" "}
              を発行したトークンに置き換えます。フィールド名はクライアントごとに異なります。
            </li>
            <li>クライアントで設定を保存し、Taskly のツールが表示されることを確認します。</li>
          </ol>
          <pre className="overflow-x-auto rounded-lg border bg-muted/30 p-4 text-xs leading-5">
            <code>{clientConfig}</code>
          </pre>
        </div>
      </section>
      <section className="space-y-3" aria-labelledby="mcp-trouble">
        <h2 id="mcp-trouble" className="text-xl font-semibold">
          接続できないとき
        </h2>
        <ul className="list-disc space-y-2 pl-6 text-sm leading-7 text-muted-foreground">
          <li>
            接続先 URL の末尾が <code>/mcp</code> で、Streamable HTTP が選択されていることを確認します。
          </li>
          <li>
            OAuth 接続の場合、Taskly
            アカウントで再接続します。トークン接続の場合は有効期限を確認し、必要に応じて{" "}
            <a href="/settings/mcp" className="font-medium text-primary underline-offset-4 hover:underline">
              設定 → MCP
            </a>{" "}
            で再発行してください。
          </li>
          <li>トークンは第三者に共有しないでください。不要になった場合は MCP 設定画面から無効にできます。</li>
        </ul>
      </section>
    </div>
  );
}
