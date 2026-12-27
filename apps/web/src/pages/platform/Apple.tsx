import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";

export default function ApplePage() {
  return (
    <div className="mx-auto max-w-5xl space-y-10">
      {/* Hero */}
      <section className="flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <Badge variant="secondary">Coming soon</Badge>
          <span className="text-sm text-muted-foreground">iPhone / iPad / Mac</span>
        </div>
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight">Apple プラットフォーム版 Taskly</h1>
        <p className="text-muted-foreground max-w-2xl">
          iOS / iPadOS / macOS
          で快適なタスク管理体験をご提供するため、ネイティブアプリを準備中です。プッシュ通知、ウィジェット、ショートカット連携などに対応予定です。
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <a href="/" className="inline-flex">
            <Button>今すぐ Web 版で試す</Button>
          </a>
          <a href="/settings/overview" className="inline-flex">
            <Button variant="outline">通知設定を確認</Button>
          </a>
        </div>
      </section>

      {/* Highlights */}
      <section className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M17 1H7a2 2 0 0 0-2 2v18l7-3 7 3V3a2 2 0 0 0-2-2Z" />
              </svg>
              プッシュ通知（iOS / macOS）
            </CardTitle>
          </CardHeader>
          <CardContent>
            朝のダイジェストや締切直前のアラートを、デバイスに合わせて最適に配信します。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M4 6a2 2 0 0 1 2-2h5v6H4V6Zm0 8h7v6H6a2 2 0 0 1-2-2v-4Zm9 6v-6h7v4a2 2 0 0 1-2 2h-5Zm7-12V6a2 2 0 0 0-2-2h-5v6h7Z" />
              </svg>
              ウィジェット / Live Activities
            </CardTitle>
          </CardHeader>
          <CardContent>
            今日のタスクをホーム画面から素早く確認。進捗をロック画面にも表示予定です。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M3 5a2 2 0 0 1 2-2h9l5 5v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm11 0v3h3" />
              </svg>
              ショートカット連携
            </CardTitle>
          </CardHeader>
          <CardContent>Siri ショートカット等との連携で、タスク追加や完了を音声や自動化で。</CardContent>
        </Card>
      </section>

      {/* FAQ / Notes */}
      <section className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>公開予定</CardTitle>
          </CardHeader>
          <CardContent>
            テストビルドの配布から段階的に公開予定です。公開時期はこのページやホームでお知らせします。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>今すぐできること</CardTitle>
          </CardHeader>
          <CardContent>
            Web 版は PWA と iCal に対応。カレンダー連携やホーム画面追加で手早く運用を始められます。
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
