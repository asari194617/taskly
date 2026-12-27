import { useEffect } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { routePath, routes } from "./routes";

export function isAppPath(pathname: string) {
  const path = routePath(pathname);
  return routes.has(path) && path !== "/login" && !path.startsWith("/login/");
}

export function usePageNavigation() {
  const navigate = useNavigate();
  const { key, hash } = useLocation();
  const navigationType = useNavigationType();

  useEffect(() => {
    // Preserve normal anchor behavior for external URLs, downloads, login and
    // static documents, and let modified clicks open separate tabs.
    function followLink(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute("download")) return;
      const target = new URL(link.href);
      if (
        target.origin !== location.origin ||
        target.hash ||
        !isAppPath(target.pathname) ||
        !isAppPath(location.pathname)
      )
        return;
      event.preventDefault();
      void navigate(target.pathname + target.search);
    }

    document.addEventListener("click", followLink);
    return () => document.removeEventListener("click", followLink);
  }, [navigate]);

  useEffect(() => {
    if (navigationType !== "POP" && !hash) window.scrollTo(0, 0);
  }, [key, navigationType, hash]);
}
