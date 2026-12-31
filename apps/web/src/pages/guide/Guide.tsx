export default function GuidePage() {
  return (
    <div className="mx-auto max-w-5xl space-y-10 py-6">
      <header className="space-y-3">
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">Taskly ガイド</h1>
        <p className="max-w-2xl text-muted-foreground">
          課題の管理を始める方法と、カレンダー・MCP 連携の設定方法を案内します。
        </p>
      </header>

      <section className="space-y-4" aria-labelledby="getting-started">
        <h2 id="getting-started" className="text-xl font-semibold">
          はじめに
        </h2>
        <ol className="grid gap-4 md:grid-cols-3">
          <li className="rounded-lg border bg-card p-5">
            <h3 className="font-semibold">1. ログインする</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              アカウントにログインして、ホームの課題一覧を開きます。
            </p>
            <a
              className="mt-3 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
              href="/login"
            >
              ログインへ →
            </a>
          </li>
          <li className="rounded-lg border bg-card p-5">
            <h3 className="font-semibold">2. 課題を確認・追加する</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              ホームで期限や内容を確認し、必要な課題を追加します。
            </p>
            <a
              className="mt-3 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
              href="/home"
            >
              課題一覧へ →
            </a>
          </li>
          <li className="rounded-lg border bg-card p-5">
            <h3 className="font-semibold">3. 設定を整える</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              通知、セキュリティ、外部連携を必要に応じて設定します。
            </p>
            <a
              className="mt-3 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
              href="/settings/overview"
            >
              設定へ →
            </a>
          </li>
        </ol>
      </section>

      <section className="space-y-4" aria-labelledby="integrations">
        <h2 id="integrations" className="text-xl font-semibold">
          外部連携
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          <a
            href="/guide/calendar"
            className="block rounded-lg border bg-card p-5 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <h3 className="font-semibold">カレンダー連携 →</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              iCal の購読 URL を発行し、予定表アプリで課題の予定を確認します。
            </p>
          </a>
          <a
            href="/guide/mcp"
            className="block rounded-lg border bg-card p-5 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <h3 className="font-semibold">MCP サーバー →</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              MCP トークンの発行と、対応クライアントへの接続方法を確認します。
            </p>
          </a>
        </div>
      </section>
    </div>
  );
}
