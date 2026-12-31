import type { ReactNode } from "react";
import AdminGuard from "../components/AdminGuard";
import { cn } from "@/lib/utils";

const sections = [
  { href: "/admin", label: "概要" },
  { href: "/admin/users", label: "ユーザー" },
  { href: "/admin/day-shift", label: "日直" },
  { href: "/admin/task-defaults", label: "課題タイプ" },
  { href: "/admin/subject", label: "教科" },
  { href: "/admin/timetable", label: "授業時間割" },
  { href: "/admin/reports", label: "通報" },
  { href: "/admin/moderation", label: "モデレーション" },
];

export default function AdminLayout({ path, children }: { path: string; children: ReactNode }) {
  return (
    <>
      <AdminGuard key={path} />
      <div className="mx-auto w-full max-w-7xl space-y-6">
        <div lang="ja" className="flex flex-wrap items-end justify-between gap-3 border-b pb-4">
          <div>
            <a href="/home" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
              ← タスクに戻る
            </a>
            <p className="mt-2 text-2xl font-semibold tracking-tight">管理画面</p>
          </div>
          <a href="/admin" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
            管理トップ
          </a>
        </div>
        <nav lang="ja" aria-label="管理画面のメニュー" className="flex gap-2 overflow-x-auto border-b pb-3">
          {sections.map((section) => (
            <a
              href={section.href}
              aria-current={path === section.href ? "page" : undefined}
              key={section.href}
              className={cn(
                "shrink-0 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                path === section.href
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              {section.label}
            </a>
          ))}
        </nav>
        <div className="min-w-0">{children}</div>
      </div>
    </>
  );
}
