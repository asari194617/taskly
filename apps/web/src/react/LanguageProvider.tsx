import * as React from "react";
import { readBrowserLanguage } from "@/lib/browser-language";
import { t, type Lang } from "@/lib/i18n";

const defaultLanguage = "ja";
const LangContext = React.createContext<{ lang: Lang; dict: ReturnType<typeof t> }>({
  lang: defaultLanguage,
  dict: t(defaultLanguage),
});

function subscribe(listener: () => void) {
  window.addEventListener("languagechange", listener);
  return () => window.removeEventListener("languagechange", listener);
}

export function LanguageProvider({
  children,
  initialLanguage = defaultLanguage,
}: { children: React.ReactNode; initialLanguage?: Lang }) {
  const lang = React.useSyncExternalStore(subscribe, () => readBrowserLanguage(navigator), () => initialLanguage);
  const value = React.useMemo(() => ({ lang, dict: t(lang) }), [lang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang() {
  return React.useContext(LangContext);
}
