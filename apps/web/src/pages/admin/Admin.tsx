const sections = [
  { href: "/admin/users", title: "ユーザー", description: "ユーザーの検索、追加、権限と利用状態の管理" },
  { href: "/admin/day-shift", title: "日直", description: "サイクル、グループ、担当順の設定" },
  {
    href: "/admin/task-defaults",
    title: "課題タイプの初期設定",
    description: "タイプごとの完了マークの初期値",
  },
  { href: "/admin/subject", title: "教科", description: "教科の追加、編集、有効期限の管理" },
  {
    href: "/admin/timetable",
    title: "授業時間割",
    description: "学期ごとの時間割、授業変更、年間行事の管理",
  },
  { href: "/admin/reports", title: "通報", description: "ユーザーから届いた通報の確認" },
  {
    href: "/admin/moderation",
    title: "モデレーション",
    description: "フラグ付き課題の確認と自動非表示の設定",
  },
];

export default function AdminPage() {
  return (
    <>
      <div className="space-y-2">
        <h1 className="text-xl font-semibold">管理メニュー</h1>
        <p className="text-sm text-muted-foreground">作業する項目を選んでください。</p>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {sections.map((section) => (
          <a
            href={section.href}
            className="group block rounded-lg border bg-card p-5 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <h2 className="font-semibold group-hover:underline">
              {section.title} <span aria-hidden="true">↗</span>
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">{section.description}</p>
          </a>
        ))}
      </div>
    </>
  );
}
