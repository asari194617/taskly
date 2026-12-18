import * as React from "react";
import { LanguageProvider, useLang } from "./LanguageProvider";
import { Toaster } from "@/components/ui/toaster";
import { gql } from "@/lib/graphql";
import { currentPathWithQueryAndHash } from "@/lib/auth-guard";

function PolicyNotice({ effectiveAt, returnPath }: { effectiveAt: string; returnPath: string }) {
  const { lang, dict } = useLang();
  const date = new Date(effectiveAt).toLocaleDateString(lang === "ja" ? "ja-JP" : "en-US");
  return (
    <aside role="status" className="fixed top-0 z-50 w-full bg-amber-100 px-4 py-3 text-center text-sm text-amber-950">
      {dict.consent.notice(date)}
      {" "}
      <a className="underline" href={`/consent?next=${encodeURIComponent(returnPath)}`}>
        {dict.consent.noticeAction}
      </a>
    </aside>
  );
}

export default function AppShell() {
  const [policyNotice, setPolicyNotice] = React.useState<{ effectiveAt: string; returnPath: string } | null>(null);
  React.useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      const path = location.pathname;
      const returnPath = currentPathWithQueryAndHash();
      const isElectivePlanner = path === "/fifth-year-electives" || path === "/fifth-year-electives/";
      const isProtected = isElectivePlanner || ["/home", "/tasks", "/settings", "/admin"].some(
        (p) => path === p || path.startsWith(p + "/")
      );
      if (!isProtected) {
        setPolicyNotice(null);
        return;
      }

      const request = new AbortController();
      controller = request;
      try {
        const me = await gql<{ me: { is_agreed_policies: boolean; policy_notice_effective_at: string } }>(
          "query{ me{ is_agreed_policies policy_notice_effective_at } }",
          undefined,
          // The planner's page guard preserves the return path when signing in.
          { redirectOnUnauthorized: !isElectivePlanner, signal: request.signal },
        );
        if (request.signal.aborted || currentPathWithQueryAndHash() !== returnPath) return;
        if (!me.me?.is_agreed_policies) {
          setPolicyNotice(null);
          location.replace(`/consent?next=${encodeURIComponent(returnPath)}`);
        } else {
          setPolicyNotice(me.me.policy_notice_effective_at
            ? { effectiveAt: me.me.policy_notice_effective_at, returnPath }
            : null);
        }
      } catch {
        // ignore errors (likely unauth)
      }
    };
    void refresh();
    document.addEventListener("astro:page-load", refresh);
    return () => {
      controller?.abort();
      document.removeEventListener("astro:page-load", refresh);
    };
  }, []);
  return (
    <LanguageProvider>
      {policyNotice && <PolicyNotice {...policyNotice} />}
      <Toaster />
    </LanguageProvider>
  );
}
