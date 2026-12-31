import { Suspense, useEffect, useLayoutEffect, type ComponentType } from "react";
import { useLocation } from "react-router";
import { Toaster } from "@/components/ui/toaster";
import { redirectIfAuthed, requireAuth } from "@/lib/auth-guard";
import type { Lang } from "@/lib/i18n";
import AdminLayout from "./layouts/AdminLayout";
import AppLayout from "./layouts/AppLayout";
import { usePageNavigation } from "./navigation";
import AppShell from "./react/AppShell";
import { LanguageProvider, useLang } from "./react/LanguageProvider";
import { getRoute, pageMetadata } from "./routes";

type InitialPage = { path: string; component: ComponentType };

function PageView({ initial }: { initial: InitialPage }) {
  const { pathname, key, search, hash } = useLocation();
  const { lang } = useLang();
  const route = getRoute(pathname);
  const { path } = route;
  const metadata = pageMetadata(pathname);
  const Page = path === initial.path ? initial.component : route.component;
  const workspace = Boolean(route.workspace);
  const pageLanguage = route.language ?? lang;
  usePageNavigation();

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("workspace-page", workspace);
  }, [workspace]);

  useLayoutEffect(() => {
    document.documentElement.lang = pageLanguage;
  }, [pageLanguage]);

  useEffect(() => {
    document.title = metadata.title;
    document.querySelector('meta[name="description"]')?.setAttribute("content", metadata.description);
    document.querySelector('link[rel="canonical"]')?.setAttribute("href", metadata.canonical);
    document.querySelector('meta[property="og:url"]')?.setAttribute("content", metadata.canonical);
    for (const [name, content] of Object.entries({
      title: metadata.title,
      description: metadata.description,
    })) {
      document.querySelector(`meta[property="og:${name}"]`)?.setAttribute("content", content);
      document.querySelector(`meta[name="twitter:${name}"]`)?.setAttribute("content", content);
    }
  }, [metadata.title, metadata.description, metadata.canonical]);

  useEffect(() => {
    if (route.requiresAuth) requireAuth();
    else if (path === "/") redirectIfAuthed("/home");
  }, [key, path, route.requiresAuth]);

  useEffect(() => {
    document.getElementById("app")?.setAttribute("data-ready", "true");
    navigator.serviceWorker?.register("/sw.js", { updateViaCache: "none" }).catch(() => {});
  }, []);

  const pageKey = pathname + search + hash;
  const content = (
    <Suspense fallback={null}>
      <Page key={pageKey} />
    </Suspense>
  );

  return (
    <>
      <AppShell requiresAuth={Boolean(route.requiresAuth)} />
      <AppLayout path={path} isWorkspace={workspace}>
        {route.admin ? <AdminLayout path={path}>{content}</AdminLayout> : content}
      </AppLayout>
    </>
  );
}

export default function App({ initial, initialLanguage }: { initial: InitialPage; initialLanguage?: Lang }) {
  return (
    <LanguageProvider initialLanguage={initialLanguage}>
      <Toaster>
        <PageView initial={initial} />
      </Toaster>
    </LanguageProvider>
  );
}
