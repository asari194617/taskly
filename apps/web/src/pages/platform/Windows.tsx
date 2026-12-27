import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";

export default function WindowsPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-10">
      {/* Hero */}
      <section className="flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <Badge variant="secondary">Coming soon</Badge>
          <span className="text-sm text-muted-foreground">Windows</span>
        </div>
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight">Windows版 Taskly</h1>
        <p className="text-muted-foreground max-w-2xl">
          Windows
          環境に最適化したネイティブアプリを準備中です。ネイティブ通知、ショートカット、オフラインアクセスなどに対応予定。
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
              ネイティブ通知
            </CardTitle>
          </CardHeader>
          <CardContent>期限の近いタスクや日直を、Windows の通知センターへ確実にお知らせします。</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M4 6a2 2 0 0 1 2-2h5v6H4V6Zm0 8h7v6H6a2 2 0 0 1-2-2v-4Zm9 6v-6h7v4a2 2 0 0 1-2 2h-5Zm7-12V6a2 2 0 0 0-2-2h-5v6h7Z" />
              </svg>
              タスクバー / ショートカット
            </CardTitle>
          </CardHeader>
          <CardContent>
            タスク作成や完了チェックをすばやく。ショートカットで日常の操作を効率化します。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M3 5a2 2 0 0 1 2-2h9l5 5v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm11 0v3h3" />
              </svg>
              オフライン対応
            </CardTitle>
          </CardHeader>
          <CardContent>ネットワークが不安定でも使えます。変更はオンライン復帰後に自動同期。</CardContent>
        </Card>
      </section>

      {/* FAQ / Notes */}
      <section className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>公開予定</CardTitle>
          </CardHeader>
          <CardContent>
            クローズドテストののち一般公開予定です。最新情報はこのページに掲載します。
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>今すぐできること</CardTitle>
          </CardHeader>
          <CardContent>
            Web 版は PWA に対応。Edge/Chrome から「アプリとしてインストール」で快適にご利用いただけます。
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
