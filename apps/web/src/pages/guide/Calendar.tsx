export default function CalendarPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-8 py-6">
      <a href="/guide" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
        ← ガイドに戻る
      </a>
      <header className="space-y-3">
        <h1 className="text-3xl font-bold tracking-tight">カレンダー連携</h1>
        <p className="text-muted-foreground">
          課題・授業時間割・年間行事予定を、対応する予定表アプリで個別に購読できます。
        </p>
      </header>
      <section className="space-y-4" aria-labelledby="calendar-steps">
        <h2 id="calendar-steps" className="text-xl font-semibold">
          設定方法
        </h2>
        <ol className="list-decimal space-y-3 pl-6 text-sm leading-7">
          <li>
            <a href="/settings/ical" className="font-medium text-primary underline-offset-4 hover:underline">
              設定 → iCal
            </a>{" "}
            を開きます。課題一覧・課題登録からも移動できます。ログインが必要です。
          </li>
          <li>種類を選びます。「授業時間割」は2026年度の電子制御工学科4年生が対象で、5年生に進級しても同じ URL を使えます。</li>
          <li>必要なら説明や有効期限を入力し、「URLを発行」を押します。</li>
          <li>発行した URL をコピーし、利用する予定表アプリに購読カレンダーとして追加します。</li>
        </ol>
      </section>
      <div className="rounded-lg border bg-card p-5 text-sm leading-7">
        <h2 className="font-semibold">URL の取り扱い</h2>
        <p className="mt-2 text-muted-foreground">
          URL を知っている人はカレンダーを閲覧できます。公開せず、安全な場所に保管してください。不要になった
          URL は iCal 設定画面から削除できます。
        </p>
      </div>
      <a
        href="https://ritzy-lift-e38.notion.site/290a3874f8c880a6b1f6e67cef05ae56?source=copy_link"
        target="_blank"
        rel="noopener noreferrer"
        className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        予定表アプリごとの詳しい手順を見る ↗
      </a>
    </div>
  );
}
