import { lazy, type ComponentType } from "react";
import { buildCanonicalUrl } from "./lib/canonical-url.mjs";
import type { Lang } from "./lib/i18n";

type PageLoader = () => Promise<{ default: ComponentType }>;
type PageOptions = {
  description?: string;
  workspace?: boolean;
  admin?: boolean;
  requiresAuth?: boolean;
  // Only set for pages whose main content is not localized.
  language?: Lang;
};

function page(title: string, load: PageLoader, options: PageOptions = {}) {
  return { title, load, component: lazy(load), ...options };
}

function admin(title: string, load: PageLoader, language: Lang | "browser" = "ja") {
  return page(`${title} | Taskly`, load, { admin: true, language: language === "browser" ? undefined : language });
}

const workspace = { workspace: true, requiresAuth: true };
const legacyLogin = page("ログイン", () => import("./pages/login/LegacyLogin"), { language: "ja" });

export const routes = new Map([
  ["/", page("Taskly", () => import("./pages/Landing"))],
  ["/403", page("アクセスが拒否されました", () => import("./pages/Forbidden"), { language: "ja" })],
  ["/404", page("ページが見つかりません", () => import("./pages/NotFound"), { language: "ja" })],
  ["/admin", admin("管理画面", () => import("./pages/admin/Admin"))],
  ["/admin/day-shift", admin("日直管理", () => import("./pages/admin/DayShift"))],
  ["/admin/moderation", admin("モデレーション", () => import("./react/admin/Moderation"))],
  ["/admin/reports", admin("通報管理", () => import("./react/AdminReports"), "en")],
  ["/admin/subject", admin("教科管理", () => import("./react/admin/Subjects"))],
  ["/admin/task-defaults", admin("課題タイプの初期設定", () => import("./react/admin/TaskDefaults"), "browser")],
  ["/admin/timetable", admin("授業時間割の管理", () => import("./features/academic-admin/AcademicAdminPage"))],
  ["/admin/users", admin("ユーザー管理", () => import("./react/admin/Users"))],
  ["/consent", page("Consent", () => import("./pages/Consent"))],
  [
    "/fifth-year-electives",
    page("5年次の選択科目 | Taskly", () => import("./features/fifth-year-electives/ElectivesPage"), {
      requiresAuth: true,
      language: "ja",
    }),
  ],
  [
    "/guide",
    page("ガイド | Taskly", () => import("./pages/guide/Guide"), {
      language: "ja",
      description: "Taskly の使い方と外部連携のガイド",
    }),
  ],
  [
    "/guide/calendar",
    page("カレンダー連携 | Taskly ガイド", () => import("./pages/guide/Calendar"), {
      language: "ja",
      description: "Taskly の iCal カレンダーを購読する方法",
    }),
  ],
  [
    "/guide/mcp",
    page("MCP サーバー | Taskly ガイド", () => import("./pages/guide/Mcp"), {
      language: "ja",
      description: "Taskly MCP サーバーの接続案内",
    }),
  ],
  ["/home", page("Home", () => import("./pages/Home"), workspace)],
  ["/login", page("ログイン", () => import("./pages/Login"), { language: "ja" })],
  ["/login/mail-code", legacyLogin],
  ["/login/passkey", legacyLogin],
  ["/login/password", legacyLogin],
  ["/login/recovery", legacyLogin],
  ["/login/select", legacyLogin],
  ["/login/totp", legacyLogin],
  [
    "/platform/android",
    page("Android版（近日対応）", () => import("./pages/platform/Android"), {
      language: "ja",
      description: "Taskly Androidアプリは現在開発中です。",
    }),
  ],
  [
    "/platform/iphone-ipad-mac",
    page("iPhone / iPad / Mac（近日対応）", () => import("./pages/platform/Apple"), {
      language: "ja",
      description: "Taskly の Apple プラットフォーム対応は現在開発中です。",
    }),
  ],
  [
    "/platform/windows",
    page("Windows版（近日対応）", () => import("./pages/platform/Windows"), {
      language: "ja",
      description: "Taskly Windowsアプリは現在開発中です。",
    }),
  ],
  ["/settings", page("More | Taskly", () => import("./react/pages/MorePage"), workspace)],
  ["/settings/api-keys", page("API Keys", () => import("./react/settings/ApiKeys"), workspace)],
  ["/settings/basic", page("Basic", () => import("./react/settings/Basic"), workspace)],
  ["/settings/ical", page("iCal", () => import("./react/settings/Ical"), workspace)],
  ["/settings/mcp", page("MCP", () => import("./react/settings/Mcp"), workspace)],
  [
    "/settings/notifications",
    page("Notifications", () => import("./react/settings/Notifications"), workspace),
  ],
  ["/settings/overview", page("Settings", () => import("./react/pages/SettingsPage"), workspace)],
  ["/settings/security", page("Security", () => import("./react/settings/Security"), workspace)],
  ["/tasks/new", page("New task | Taskly", () => import("./react/TaskCreatePage"), workspace)],
  ["/timetable", page("時間割 | Taskly", () => import("./features/academic/TimetablePage"), workspace)],
]);

export function routePath(pathname: string) {
  return pathname.replace(/\/$/, "") || "/";
}

export function getRoute(pathname: string) {
  const path = routePath(pathname);
  const route = routes.get(path);
  if (route) return { path, ...route };
  return { path: "/404", ...routes.get("/404")! };
}

export function pageMetadata(pathname: string) {
  const route = getRoute(pathname);
  return {
    title: route.title,
    description: route.description ?? "タスク管理・通知サービス",
    canonical: buildCanonicalUrl({ pathname: route.path }, import.meta.env.PUBLIC_SITE_URL),
  };
}
